import type { DropResult } from '@hello-pangea/dnd'
import { loggerService } from '@logger'
import {
  DraggableVirtualList,
  type DraggableVirtualListRef,
  useDraggableReorder
} from '@renderer/components/DraggableList'
import { DeleteIcon, EditIcon } from '@renderer/components/Icons'
import { ProviderAvatar } from '@renderer/components/ProviderAvatar'
import { useAllProviders, useProviders } from '@renderer/hooks/useProvider'
import { useTimer } from '@renderer/hooks/useTimer'
import ImageStorage from '@renderer/services/ImageStorage'
import { useMobileBack } from '@renderer/services/mobile/back'
import { runtimeCapabilities } from '@renderer/services/mobile/runtime'
import type { Provider } from '@renderer/types'
import { isSystemProvider } from '@renderer/types'
import { getFancyProviderName, matchKeywordsInModel, matchKeywordsInProvider, uuid } from '@renderer/utils'
import { inferProviderPlatform, PLATFORM_NAMES, PROVIDER_PLATFORMS, type ProviderPlatform } from '@shared/platforms'
import type { MenuProps } from 'antd'
import { Button, Dropdown, Empty, Input, Select, Tag } from 'antd'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpToLine,
  GripVertical,
  Link2,
  MoreHorizontal,
  PlusIcon,
  Search,
  UserPen
} from 'lucide-react'
import type { FC } from 'react'
import { startTransition, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import styled from 'styled-components'

import AddProviderPopup from './AddProviderPopup'
import ModelNotesPopup from './ModelNotesPopup'
import PlatformSettings from './PlatformSettings'
import ProviderSetting from './ProviderSetting'

const logger = loggerService.withContext('ProviderList')

const BUTTON_WRAPPER_HEIGHT = 50

interface ProviderListProps {
  /** Whether in onboarding mode for new users */
  isOnboarding?: boolean
  /** Optional mobile parent header hook to avoid stacking duplicate detail headers */
  onMobileHeaderChange?: (header: { title: string; onBack: () => void } | null) => void
}

const ProviderList: FC<ProviderListProps> = ({ isOnboarding = false, onMobileHeaderChange }) => {
  const [searchParams, setSearchParams] = useSearchParams()
  const providers = useAllProviders()
  const { updateProviders, addProvider, removeProvider, updateProvider } = useProviders()
  const { setTimeoutTimer } = useTimer()
  const [selectedProvider, _setSelectedProvider] = useState<Provider>(providers[0])
  const { t } = useTranslation()
  const [searchText, setSearchText] = useState<string>('')
  const [platform, setPlatform] = useState<ProviderPlatform>(
    providers[0] ? inferProviderPlatform(providers[0]) : 'openai'
  )
  const [mobileDetail, setMobileDetail] = useState(false)
  const closeMobileDetail = useCallback(() => setMobileDetail(false), [])
  useMobileBack(runtimeCapabilities.android && mobileDetail, closeMobileDetail)
  const [catalogVisible, setCatalogVisible] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [providerLogos, setProviderLogos] = useState<Record<string, string>>({})
  const listRef = useRef<DraggableVirtualListRef>(null)

  const mobileDetailTitle = catalogVisible
    ? `${PLATFORM_NAMES[platform]} · ${t('platform.models_title')}`
    : selectedProvider
      ? getFancyProviderName(selectedProvider)
      : t('settings.provider.title')

  useEffect(() => {
    if (!onMobileHeaderChange) return
    if (runtimeCapabilities.android && mobileDetail) {
      onMobileHeaderChange({ title: mobileDetailTitle, onBack: closeMobileDetail })
    } else {
      onMobileHeaderChange(null)
    }
    return () => {
      onMobileHeaderChange(null)
    }
  }, [closeMobileDetail, mobileDetail, mobileDetailTitle, onMobileHeaderChange])

  const setSelectedProvider = useCallback((provider: Provider) => {
    startTransition(() => {
      if (provider) {
        setMobileDetail(true)
        setPlatform(inferProviderPlatform(provider))
      }
      _setSelectedProvider(provider)
      setCatalogVisible(false)
    })
  }, [])

  const currentPlatform = providers.find((provider) => provider.id === selectedProvider?.id)?.platform
  useEffect(() => {
    if (currentPlatform) setPlatform(currentPlatform)
  }, [currentPlatform])

  useEffect(() => {
    let cancelled = false
    const loadAllLogos = async () => {
      const entries = await Promise.all(
        providers
          .filter((provider) => Boolean(provider.id))
          .map(async (provider) => {
            try {
              const logoData = await ImageStorage.get(`provider-${provider.id}`)
              return logoData ? ([provider.id, logoData] as const) : null
            } catch (error) {
              logger.error(`Failed to load logo for provider ${provider.id}`, error as Error)
              return null
            }
          })
      )
      if (cancelled) return
      const logos: Record<string, string> = {}
      for (const entry of entries) {
        if (entry) logos[entry[0]] = entry[1]
      }
      setProviderLogos(logos)
    }

    void loadAllLogos()
    return () => {
      cancelled = true
    }
  }, [providers])

  useEffect(() => {
    const providerId = searchParams.get('id')
    if (!providerId) return

    const provider = providers.find((p) => p.id === providerId)
    if (provider) {
      setSearchText('')
      setSelectedProvider(provider)
      const targetPlatform = inferProviderPlatform(provider)
      const index = providers
        .filter((p) => inferProviderPlatform(p) === targetPlatform)
        .findIndex((p) => p.id === providerId)
      if (index >= 0) {
        setTimeoutTimer(
          'scroll-to-selected-provider',
          () => listRef.current?.scrollToIndex(index, { align: 'center' }),
          100
        )
      }
    } else if (providers[0]) {
      setSelectedProvider(providers[0])
    }
    const nextParams = new URLSearchParams(searchParams)
    nextParams.delete('id')
    setSearchParams(nextParams, { replace: true })
  }, [providers, searchParams, setSearchParams, setSelectedProvider, setTimeoutTimer])

  const onAddProvider = async () => {
    const {
      name: providerName,
      type,
      platform: selectedPlatform,
      logo
    } = await AddProviderPopup.show(undefined, platform)

    if (!providerName.trim()) {
      return
    }

    const provider = {
      id: uuid(),
      name: providerName.trim(),
      type,
      platform: selectedPlatform,
      apiKey: '',
      apiHost: '',
      models: [],
      enabled: true,
      isSystem: false
    } as Provider

    let updatedLogos = { ...providerLogos }
    if (logo) {
      try {
        await ImageStorage.set(`provider-${provider.id}`, logo)
        updatedLogos = {
          ...updatedLogos,
          [provider.id]: logo
        }
        setProviderLogos(updatedLogos)
      } catch (error) {
        logger.error('Failed to save logo', error as Error)
        window.toast.error(t('message.error.save_provider_logo'))
      }
    }

    addProvider(provider)
    setSelectedProvider(provider)
  }

  const moveFilteredProvider = useCallback(
    (providerId: string, target: 'up' | 'down' | 'top') => {
      const samePlatform = providers.filter((p) => inferProviderPlatform(p) === platform)
      const currentIdx = samePlatform.findIndex((p) => p.id === providerId)
      if (currentIdx === -1) return
      const nextIdx = target === 'top' ? 0 : target === 'up' ? currentIdx - 1 : currentIdx + 1
      if (nextIdx < 0 || nextIdx >= samePlatform.length || nextIdx === currentIdx) return
      const reorderedPlatform = [...samePlatform]
      const [moved] = reorderedPlatform.splice(currentIdx, 1)
      reorderedPlatform.splice(nextIdx, 0, moved)
      let cursor = 0
      const updated = providers.map((p) => (inferProviderPlatform(p) === platform ? reorderedPlatform[cursor++] : p))
      updateProviders(updated)
    },
    [platform, providers, updateProviders]
  )

  const getDropdownMenus = (provider: Provider): MenuProps['items'] => {
    const noteMenu = {
      label: t('settings.provider.notes.title'),
      key: 'notes',
      icon: <UserPen size={14} />,
      onClick: () => ModelNotesPopup.show({ provider })
    }

    const editMenu = {
      label: t('common.edit'),
      key: 'edit',
      icon: <EditIcon size={14} />,
      async onClick() {
        const { name, type, platform: nextPlatform, logoFile, logo } = await AddProviderPopup.show(provider)

        if (name) {
          updateProvider({ ...provider, name, type, platform: nextPlatform })
          setPlatform(nextPlatform)
          if (provider.id) {
            if (logo) {
              try {
                await ImageStorage.set(`provider-${provider.id}`, logo)
                setProviderLogos((prev) => ({
                  ...prev,
                  [provider.id]: logo
                }))
              } catch (error) {
                logger.error('Failed to save logo', error as Error)
                window.toast.error(t('message.error.update_provider_logo'))
              }
            } else if (logo === undefined && logoFile === undefined) {
              try {
                await ImageStorage.set(`provider-${provider.id}`, '')
                setProviderLogos((prev) => {
                  const newLogos = { ...prev }
                  delete newLogos[provider.id]
                  return newLogos
                })
              } catch (error) {
                logger.error('Failed to reset logo', error as Error)
              }
            }
          }
        }
      }
    }

    const deleteMenu = {
      label: t('common.delete'),
      key: 'delete',
      icon: <DeleteIcon size={14} className="lucide-custom" />,
      danger: true,
      async onClick() {
        window.modal.confirm({
          title: t('settings.provider.delete.title'),
          content: t('settings.provider.delete.content'),
          okButtonProps: { danger: true },
          okText: t('common.delete'),
          centered: true,
          onOk: async () => {
            // 删除provider前先清理其logo
            if (provider.id) {
              try {
                await ImageStorage.remove(`provider-${provider.id}`)
                setProviderLogos((prev) => {
                  const newLogos = { ...prev }
                  delete newLogos[provider.id]
                  return newLogos
                })
              } catch (error) {
                logger.error('Failed to delete logo', error as Error)
              }
            }

            const remaining = providers.filter((p) => p.id !== provider.id)
            const nextProvider =
              remaining.find((p) => inferProviderPlatform(p) === platform) ??
              remaining.find((p) => isSystemProvider(p)) ??
              remaining[0]
            removeProvider(provider)
            if (runtimeCapabilities.android) {
              _setSelectedProvider(nextProvider)
              if (!nextProvider || selectedProvider?.id === provider.id) {
                setMobileDetail(false)
              }
            } else if (nextProvider) {
              setSelectedProvider(nextProvider)
            } else {
              _setSelectedProvider(undefined as unknown as Provider)
            }
          }
        })
      }
    }

    const samePlatformProviders = providers.filter((p) => inferProviderPlatform(p) === platform)
    const platformIdx = samePlatformProviders.findIndex((p) => p.id === provider.id)
    const mobileSortMenus: MenuProps['items'] = runtimeCapabilities.android
      ? [
          ...(platformIdx > 0
            ? [
                {
                  label: t('mobile.sort.moveTop'),
                  key: 'move-top',
                  icon: <ArrowUpToLine size={14} />,
                  onClick: () => moveFilteredProvider(provider.id, 'top')
                },
                {
                  label: t('mobile.sort.moveUp'),
                  key: 'move-up',
                  icon: <ArrowUp size={14} />,
                  onClick: () => moveFilteredProvider(provider.id, 'up')
                }
              ]
            : []),
          ...(platformIdx >= 0 && platformIdx < samePlatformProviders.length - 1
            ? [
                {
                  label: t('mobile.sort.moveDown'),
                  key: 'move-down',
                  icon: <ArrowDown size={14} />,
                  onClick: () => moveFilteredProvider(provider.id, 'down')
                }
              ]
            : [])
        ]
      : []

    const menus = [...mobileSortMenus, editMenu, noteMenu, deleteMenu]

    if (providers.filter((p) => p.id === provider.id).length > 1) {
      return menus
    }

    if (isSystemProvider(provider)) {
      return [...mobileSortMenus, noteMenu]
    } else if (provider.isSystem) {
      // 这里是处理数据中存在新版本删掉的系统提供商的情况
      // 未来期望能重构一下，不要依赖isSystem字段
      return [...mobileSortMenus, noteMenu, deleteMenu]
    } else {
      return menus
    }
  }

  const filteredProviders = providers.filter((provider) => {
    if (inferProviderPlatform(provider) !== platform) return false

    const keywords = searchText.toLowerCase().split(/\s+/).filter(Boolean)
    const isProviderMatch = matchKeywordsInProvider(keywords, provider)
    const isModelMatch = provider.models.some((model) => matchKeywordsInModel(keywords, model))
    return isProviderMatch || isModelMatch
  })

  const { onDragEnd: handleReorder, itemKey } = useDraggableReorder({
    originalList: providers,
    filteredList: filteredProviders,
    onUpdate: updateProviders,
    itemKey: 'id'
  })

  const handleDragStart = useCallback(() => {
    setDragging(true)
  }, [])

  const handleDragEnd = useCallback(
    (result: DropResult) => {
      setDragging(false)
      handleReorder(result)
    },
    [handleReorder]
  )

  return (
    <Container className="provider-page selectable">
      {runtimeCapabilities.android && mobileDetail && !onMobileHeaderChange && (
        <div className="mobile-detail-header">
          <Button type="text" className="mobile-back-btn" icon={<ArrowLeft size={18} />} onClick={closeMobileDetail}>
            {t('common.back')}
          </Button>
          <div className="mobile-detail-title">{mobileDetailTitle}</div>
        </div>
      )}
      <ProviderListContainer
        style={
          runtimeCapabilities.android
            ? { display: mobileDetail ? 'none' : 'flex', width: '100%', minWidth: 0, minHeight: 0, flex: 1 }
            : undefined
        }>
        <div className="provider-catalog-controls" style={{ padding: 8 }}>
          <Select
            aria-label={t('platform.label')}
            value={platform}
            style={{ width: '100%' }}
            options={PROVIDER_PLATFORMS.map((value) => ({ value, label: PLATFORM_NAMES[value] }))}
            onChange={(value: ProviderPlatform) => {
              setPlatform(value)
              _setSelectedProvider(providers.find((p) => inferProviderPlatform(p) === value) as Provider)
            }}
          />
          <Button
            block
            style={{ marginTop: 8 }}
            type={catalogVisible ? 'primary' : 'default'}
            onClick={() => {
              setCatalogVisible(true)
              setMobileDetail(true)
            }}>
            {t('platform.models_title')}
          </Button>
        </div>
        <AddButtonWrapper>
          <Input
            type="text"
            placeholder={t('settings.provider.search')}
            value={searchText}
            style={{ borderRadius: 'var(--list-item-border-radius)', height: 35 }}
            prefix={<Search size={14} />}
            onChange={(e) => setSearchText(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
              if (e.key === 'Escape' && searchText) {
                e.preventDefault()
                e.stopPropagation()
                setSearchText('')
              }
            }}
            allowClear
            disabled={dragging}
          />
        </AddButtonWrapper>
        <DraggableVirtualList
          ref={listRef}
          list={filteredProviders}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          estimateSize={useCallback(() => (runtimeCapabilities.android ? 56 : 40), [])}
          itemKey={itemKey}
          overscan={3}
          style={{
            flex: 1,
            minHeight: 0
          }}
          scrollerStyle={{
            padding: 8,
            paddingRight: 5
          }}
          itemContainerStyle={{ paddingBottom: 5 }}>
          {(provider) => (
            <Dropdown menu={{ items: getDropdownMenus(provider) }} trigger={['contextMenu']}>
              <ProviderListItem
                key={provider.id}
                className={provider.id === selectedProvider?.id ? 'active' : ''}
                onClick={() => setSelectedProvider(provider)}>
                {!runtimeCapabilities.android && (
                  <DragHandle>
                    <GripVertical size={12} />
                  </DragHandle>
                )}
                <ProviderAvatar
                  style={{
                    width: 24,
                    height: 24
                  }}
                  provider={provider}
                  customLogos={providerLogos}
                />
                <ProviderItemName className="text-nowrap">{getFancyProviderName(provider)}</ProviderItemName>
                {provider.enabled && (
                  <Tag color="green" style={{ marginLeft: 'auto', marginRight: 0, borderRadius: 16 }}>
                    ON
                  </Tag>
                )}
                {runtimeCapabilities.android && (
                  <Dropdown menu={{ items: getDropdownMenus(provider) }} trigger={['click']}>
                    <Button
                      type="text"
                      aria-label={t('common.more')}
                      icon={<MoreHorizontal size={20} />}
                      onClick={(event) => event.stopPropagation()}
                    />
                  </Dropdown>
                )}
              </ProviderListItem>
            </Dropdown>
          )}
        </DraggableVirtualList>
        <AddButtonWrapper style={runtimeCapabilities.android ? { display: 'flex', gap: 8 } : undefined}>
          <Button
            style={{ flex: 1, width: '100%', borderRadius: 'var(--list-item-border-radius)' }}
            icon={<PlusIcon size={16} />}
            onClick={onAddProvider}
            disabled={dragging}>
            {t('button.add')}
          </Button>
          {runtimeCapabilities.android && (
            <Button
              style={{ flex: 1, borderRadius: 'var(--list-item-border-radius)' }}
              icon={<Link2 size={16} />}
              onClick={() => {
                void import('./ProviderImportPopup').then(({ promptManualProviderImport }) =>
                  promptManualProviderImport()
                )
              }}
              disabled={dragging}>
              {t('settings.provider.import_link')}
            </Button>
          )}
        </AddButtonWrapper>
      </ProviderListContainer>
      {(!runtimeCapabilities.android || mobileDetail) &&
        (catalogVisible ? (
          <PlatformSettings platform={platform} key={platform} />
        ) : selectedProvider &&
          providers.some((p) => p.id === selectedProvider.id && inferProviderPlatform(p) === platform) ? (
          <ProviderSetting providerId={selectedProvider.id} key={selectedProvider.id} isOnboarding={isOnboarding} />
        ) : (
          <Empty style={{ margin: 'auto' }} description={t('settings.provider.empty')} />
        ))}
    </Container>
  )
}

const Container = styled.div`
  width: 100%;
  display: flex;
  flex-direction: row;
  justify-content: space-between;
`

const ProviderListContainer = styled.div`
  display: flex;
  flex-direction: column;
  min-width: calc(var(--settings-width) + 10px);
  padding-bottom: 5px;
  border-right: 0.5px solid var(--color-border);
`

const ProviderListItem = styled.div`
  display: flex;
  flex-direction: row;
  align-items: center;
  padding: 5px 10px;
  width: 100%;
  border-radius: var(--list-item-border-radius);
  font-size: 14px;
  transition: all 0.2s ease-in-out;
  border: 0.5px solid transparent;
  user-select: none;
  cursor: pointer;
  &:hover {
    background: var(--color-background-soft);
  }
  &.active {
    background: var(--color-background-soft);
    border: 0.5px solid var(--color-border);
    font-weight: bold !important;
  }
`

const DragHandle = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  margin-left: -8px;
  width: 12px;
  color: var(--color-text-3);
  opacity: 0;
  transition: opacity 0.2s ease-in-out;
  cursor: grab;

  ${ProviderListItem}:hover & {
    opacity: 1;
  }

  &:active {
    cursor: grabbing;
  }
`

const ProviderItemName = styled.div`
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  margin-left: 10px;
  font-weight: 500;
`

const AddButtonWrapper = styled.div`
  height: ${BUTTON_WRAPPER_HEIGHT}px;
  flex-direction: row;
  justify-content: center;
  align-items: center;
  padding: 10px 8px;
  html[data-runtime='android'] & {
    height: auto;
    flex-shrink: 0;
    padding: 4px 8px;
    .ant-input-affix-wrapper { min-height: 48px; }
  }
`

export default ProviderList
