import ModelAvatar from '@renderer/components/Avatar/ModelAvatar'
import ModelTagsWithLabel from '@renderer/components/ModelTagsWithLabel'
import { isEmbeddingModel, isRerankModel } from '@renderer/config/models'
import { reasoningUsage } from '@renderer/services/ReasoningUsageService'
import { useAppSelector } from '@renderer/store'
import type { Model, ThinkingOption } from '@renderer/types'
import { getModelPresentation } from '@renderer/utils/modelPresentation'
import { type ModelProviderSelection, resolveModelProviderSelection } from '@shared/modelProviderSelection'
import { PLATFORM_NAMES, PROVIDER_PLATFORMS, type ProviderPlatform } from '@shared/platforms'
import { normalizeReasoningEffort, REASONING_EFFORTS } from '@shared/reasoning'
import { Input } from 'antd'
import { Check, CircleAlert, Search } from 'lucide-react'
import type { FC } from 'react'
import { useMemo, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import MobileBottomSheet from './MobileBottomSheet'

export interface MobileModelPickerSheetProps {
  open: boolean
  onClose: () => void
  selection: ModelProviderSelection
  onChange: (selection: ModelProviderSelection) => void
  showEffort?: boolean
  reasoningEffort?: ThinkingOption
  onReasoningEffortChange?: (effort: ThinkingOption) => void
  filter?: (model: Model) => boolean
  backScope?: string
}

const MobileModelPickerSheet: FC<MobileModelPickerSheetProps> = ({
  open,
  onClose,
  selection,
  onChange,
  showEffort = false,
  reasoningEffort,
  onReasoningEffortChange,
  filter,
  backScope
}) => {
  const { t } = useTranslation()
  const llm = useAppSelector((state) => state.llm)
  const [searchText, setSearchText] = useState('')
  const [platformFilter, setPlatformFilter] = useState<'all' | ProviderPlatform>('all')

  const resolved = useMemo(() => resolveModelProviderSelection(selection, llm), [selection, llm])
  const effectiveEffort = useSyncExternalStore(reasoningUsage.subscribe, () =>
    reasoningUsage.get(selection.providerId || '', selection.modelId || '')
  )

  const normalizedQuery = searchText.trim().toLowerCase()

  const groupedModels = useMemo(() => {
    const groups: Array<{
      platform?: ProviderPlatform
      label: string
      options: Array<{
        platform?: ProviderPlatform
        id: string
        label: string
        secondary?: string
        model?: Model
        disabled: boolean
      }>
    }> = PROVIDER_PLATFORMS.filter((platform) => platformFilter === 'all' || platformFilter === platform).map(
      (platform) => ({
        platform,
        label: PLATFORM_NAMES[platform],
        options: llm.platformModels[platform]
          .filter((definition) => {
            const model = { ...definition, provider: '' }
            if (isEmbeddingModel(model) || isRerankModel(model)) return false
            if (filter && !filter(model)) return false
            if (!normalizedQuery) return true
            const presentation = getModelPresentation(model)
            return (
              presentation.searchText.includes(normalizedQuery) ||
              definition.id.toLowerCase().includes(normalizedQuery) ||
              PLATFORM_NAMES[platform].toLowerCase().includes(normalizedQuery)
            )
          })
          .map((definition) => {
            const model: Model = { ...definition, provider: '' }
            const presentation = getModelPresentation(model)
            return {
              platform,
              id: definition.id,
              label: presentation.primary,
              secondary: presentation.secondary,
              model,
              disabled: false
            }
          })
      })
    )

    if (selection.modelId && !resolved.definition && !normalizedQuery && platformFilter === 'all') {
      groups.push({
        platform: selection.platform,
        label: t('settings.modelSelection.unavailable'),
        options: [
          {
            platform: selection.platform,
            id: selection.modelId,
            label: selection.modelId,
            secondary: undefined,
            model: undefined,
            disabled: true
          }
        ]
      })
    }

    return groups.filter((group) => group.options.length > 0)
  }, [
    filter,
    llm.platformModels,
    normalizedQuery,
    platformFilter,
    resolved.definition,
    selection.modelId,
    selection.platform,
    t
  ])

  const providerOptions = useMemo(() => {
    const list = resolved.providers.map((provider) => ({
      id: provider.id,
      name: provider.name,
      disabled: false
    }))
    if (selection.providerId && !resolved.provider) {
      const existing = llm.providers.find((provider) => provider.id === selection.providerId)
      list.push({
        id: selection.providerId,
        name: `${existing?.name || selection.providerId} (${t('settings.modelSelection.unavailable')})`,
        disabled: true
      })
    }
    return list
  }, [llm.providers, resolved.provider, resolved.providers, selection.providerId, t])

  const issue =
    resolved.model && (isEmbeddingModel(resolved.model) || isRerankModel(resolved.model))
      ? 'modelUnavailable'
      : resolved.issue

  const issueText = issue
    ? t(
        issue === 'modelUnavailable'
          ? 'settings.modelSelection.modelUnavailable'
          : 'settings.modelSelection.providerUnavailable'
      )
    : undefined

  const activeEffort = normalizeReasoningEffort(reasoningEffort)

  const handleSelectModel = (platform: ProviderPlatform, modelId: string) => {
    // Preserve existing providerId contract: switching model never silently overwrites providerId.
    onChange({ ...selection, platform, modelId })
  }

  const handleSelectProvider = (providerId: string, disabled: boolean) => {
    if (disabled) return
    onChange({ ...selection, providerId })
  }

  return (
    <MobileBottomSheet
      open={open}
      onClose={onClose}
      backScope={backScope}
      testId="mobile-model-picker-sheet"
      title={t('mobile.modelPicker.title')}
      maxHeightRatio={0.86}>
      <SheetContent>
        {issueText && (
          <IssueBanner role="alert" data-testid="mobile-model-picker-issue">
            <CircleAlert size={16} />
            <span>{issueText}</span>
          </IssueBanner>
        )}

        <Section>
          <SectionTitle>{t('mobile.modelPicker.providerSection')}</SectionTitle>
          {providerOptions.length > 0 ? (
            <ProviderChipList data-testid="mobile-provider-options">
              {providerOptions.map((provider) => {
                const selected = selection.providerId === provider.id
                return (
                  <ProviderChip
                    key={provider.id}
                    type="button"
                    disabled={provider.disabled}
                    aria-pressed={selected}
                    data-provider-id={provider.id}
                    $selected={selected}
                    $invalid={provider.disabled}
                    onClick={() => handleSelectProvider(provider.id, provider.disabled)}>
                    <span>{provider.name}</span>
                    {selected && !provider.disabled && <Check size={14} />}
                  </ProviderChip>
                )
              })}
            </ProviderChipList>
          ) : (
            <EmptyHint>{t('mobile.modelPicker.noProviders')}</EmptyHint>
          )}
        </Section>

        {showEffort && onReasoningEffortChange && (
          <Section>
            <SectionHeaderRow>
              <SectionTitle>{t('mobile.modelPicker.reasoningSection')}</SectionTitle>
              {effectiveEffort && (
                <EffortBadge>
                  {t('chat.effectiveReasoning', {
                    requested: effectiveEffort.requested,
                    effective: effectiveEffort.effective
                  })}
                </EffortBadge>
              )}
            </SectionHeaderRow>
            <EffortChipList>
              {REASONING_EFFORTS.map((effort) => {
                const selected = activeEffort === effort
                return (
                  <EffortChip
                    key={effort}
                    type="button"
                    aria-pressed={selected}
                    $selected={selected}
                    onClick={() => onReasoningEffortChange(effort)}>
                    {effort}
                  </EffortChip>
                )
              })}
            </EffortChipList>
          </Section>
        )}

        <Section>
          <SectionTitle>{t('mobile.modelPicker.modelSection')}</SectionTitle>
          <SearchWrapper>
            <Input
              data-testid="mobile-model-search"
              prefix={<Search size={16} color="var(--color-text-3)" />}
              placeholder={t('mobile.modelPicker.searchPlaceholder')}
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
              allowClear
            />
          </SearchWrapper>
          <PlatformPills data-swipe-ignore="true">
            <PlatformPill type="button" $active={platformFilter === 'all'} onClick={() => setPlatformFilter('all')}>
              {t('models.all')}
            </PlatformPill>
            {PROVIDER_PLATFORMS.map((platform) => (
              <PlatformPill
                key={platform}
                type="button"
                $active={platformFilter === platform}
                onClick={() => setPlatformFilter(platform)}>
                {PLATFORM_NAMES[platform]}
              </PlatformPill>
            ))}
          </PlatformPills>

          <ModelGroupList data-testid="mobile-model-options">
            {groupedModels.length === 0 ? (
              <EmptyHint>{t('models.no_matches')}</EmptyHint>
            ) : (
              groupedModels.map((group) => (
                <ModelGroup key={group.label}>
                  <ModelGroupLabel>{group.label}</ModelGroupLabel>
                  {group.options.map((option) => {
                    const selected = selection.platform === option.platform && selection.modelId === option.id
                    return (
                      <ModelRow
                        key={`${option.platform}:${option.id}`}
                        type="button"
                        disabled={option.disabled}
                        aria-pressed={selected}
                        data-model-key={JSON.stringify([option.platform, option.id])}
                        $selected={selected}
                        onClick={() => {
                          if (!option.disabled && option.platform) {
                            handleSelectModel(option.platform, option.id)
                          }
                        }}>
                        {option.model && <ModelAvatar model={option.model} size={24} />}
                        <ModelMeta>
                          <ModelName>{option.label}</ModelName>
                          {option.secondary && <ModelId>{option.id}</ModelId>}
                        </ModelMeta>
                        {option.model && <ModelTagsWithLabel model={option.model} showLabel={false} showFree={false} />}
                        {selected && <Check size={16} color="var(--color-primary)" />}
                      </ModelRow>
                    )
                  })}
                </ModelGroup>
              ))
            )}
          </ModelGroupList>
        </Section>
      </SheetContent>
    </MobileBottomSheet>
  )
}

const SheetContent = styled.div`
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 12px 14px 16px;
`

const IssueBanner = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 0.5px solid var(--color-error-border);
  background: var(--color-error-bg);
  color: var(--color-error);
  font-size: 13px;
  line-height: 1.4;
`

const Section = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
`

const SectionHeaderRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
`

const SectionTitle = styled.div`
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text-2);
`

const EffortBadge = styled.span`
  font-size: 12px;
  color: var(--color-text-3);
`

const ProviderChipList = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
`

const ProviderChip = styled.button<{ $selected: boolean; $invalid: boolean }>`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 40px;
  padding: 6px 12px;
  border-radius: 10px;
  border: 1px solid
    ${(props) =>
      props.$invalid ? 'var(--color-error-border)' : props.$selected ? 'var(--color-primary)' : 'var(--color-border)'};
  background: ${(props) => (props.$selected ? 'var(--color-primary-mute)' : 'var(--color-background-soft)')};
  color: ${(props) =>
    props.$invalid ? 'var(--color-error)' : props.$selected ? 'var(--color-primary)' : 'var(--color-text)'};
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: ${(props) => (props.$invalid ? 'not-allowed' : 'pointer')};
  opacity: ${(props) => (props.$invalid ? 0.7 : 1)};
`

const EffortChipList = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
`

const EffortChip = styled.button<{ $selected: boolean }>`
  min-height: 38px;
  padding: 4px 12px;
  border-radius: 18px;
  border: 1px solid ${(props) => (props.$selected ? 'var(--color-primary)' : 'var(--color-border)')};
  background: ${(props) => (props.$selected ? 'var(--color-primary)' : 'var(--color-background-soft)')};
  color: ${(props) => (props.$selected ? '#ffffff' : 'var(--color-text-2)')};
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
`

const SearchWrapper = styled.div`
  width: 100%;
`

const PlatformPills = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  padding: 2px 0;
  scrollbar-width: none;
  &::-webkit-scrollbar {
    display: none;
  }
`

const PlatformPill = styled.button<{ $active: boolean }>`
  min-height: 34px;
  padding: 0 12px;
  border-radius: 17px;
  border: 1px solid ${(props) => (props.$active ? 'var(--color-primary)' : 'var(--color-border)')};
  background: ${(props) => (props.$active ? 'var(--color-primary-mute)' : 'var(--color-background-soft)')};
  color: ${(props) => (props.$active ? 'var(--color-primary)' : 'var(--color-text-2)')};
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
`

const ModelGroupList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 10px;
`

const ModelGroup = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;
`

const ModelGroupLabel = styled.div`
  font-size: 12px;
  font-weight: 600;
  color: var(--color-text-3);
  padding: 4px 4px 2px;
`

const ModelRow = styled.button<{ $selected: boolean }>`
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 48px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid ${(props) => (props.$selected ? 'var(--color-primary)' : 'transparent')};
  background: ${(props) => (props.$selected ? 'var(--color-primary-mute)' : 'var(--color-background-soft)')};
  color: var(--color-text);
  font: inherit;
  text-align: left;
  cursor: pointer;

  &:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
`

const ModelMeta = styled.span`
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
`

const ModelName = styled.span`
  font-size: 14px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const ModelId = styled.span`
  font-size: 12px;
  color: var(--color-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const EmptyHint = styled.div`
  font-size: 13px;
  color: var(--color-text-3);
  padding: 10px 6px;
`

export default MobileModelPickerSheet
