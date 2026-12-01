import { Navbar, NavbarCenter } from '@renderer/components/app/Navbar'
import Scrollbar from '@renderer/components/Scrollbar'
import { useAssistants } from '@renderer/hooks/useAssistant'
import { runtimeCapabilities } from '@renderer/services/mobile/runtime'
import { Button, Divider as AntDivider } from 'antd'
import {
  ArrowLeft,
  ChevronRight,
  Cloud,
  HardDrive,
  MonitorCog,
  Package,
  Settings2,
  SlidersHorizontal,
  Zap
} from 'lucide-react'
import type { FC } from 'react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import styled from 'styled-components'

const AssistantSettingsTab = lazy(
  () => import('@renderer/pages/home/components/ChatNavBar/Tools/SettingsTab/AssistantSettingsTab')
)
const DataSettings = lazy(() => import('./DataSettings/DataSettings'))
const DisplaySettings = lazy(() => import('./DisplaySettings/DisplaySettings'))
const GeneralSettings = lazy(() => import('./GeneralSettings'))
const ModelSettings = lazy(() => import('./ModelSettings/ModelSettings'))
const ProviderList = lazy(() => import('./ProviderSettings/ProviderList'))
const QuickPhraseSettings = lazy(() => import('./QuickPhraseSettings'))

const MobileReadingSettings: FC = () => {
  const { assistants } = useAssistants()
  const location = useLocation()
  const targetId = (location.state as { assistantId?: string } | null)?.assistantId
  const assistant = assistants.find((item) => item.id === targetId) ?? assistants[0]
  if (!assistant) return null
  return <AssistantSettingsTab assistant={assistant} />
}

const SettingsPage: FC = () => {
  const { pathname, state } = useLocation()
  const navigate = useNavigate()
  const { t } = useTranslation()

  const isRoute = (path: string): string => (pathname === path || pathname.startsWith(`${path}/`) ? 'active' : '')
  const subRoute = pathname.split('/')[2] || ''
  const isMobileIndex = runtimeCapabilities.android && !subRoute

  const mobileEntries = [
    {
      key: 'provider',
      label: t('settings.provider.title'),
      description: t('mobile.settingsIndex.providerDesc'),
      icon: Cloud
    },
    {
      key: 'model',
      label: t('settings.model'),
      description: t('mobile.settingsIndex.modelDesc'),
      icon: Package
    },
    {
      key: 'reading',
      label: t('mobile.settingsIndex.reading'),
      description: t('mobile.settingsIndex.readingDesc'),
      icon: SlidersHorizontal
    },
    {
      key: 'general',
      label: t('settings.general.label'),
      description: t('mobile.settingsIndex.generalDesc'),
      icon: Settings2
    },
    {
      key: 'display',
      label: t('settings.display.title'),
      description: t('mobile.settingsIndex.displayDesc'),
      icon: MonitorCog
    },
    {
      key: 'data',
      label: t('settings.data.title'),
      description: t('mobile.settingsIndex.dataDesc'),
      icon: HardDrive
    },
    {
      key: 'quickphrase',
      label: t('settings.quickPhrase.title'),
      description: t('mobile.settingsIndex.quickPhraseDesc'),
      icon: Zap
    }
  ]

  const activeEntry = mobileEntries.find((entry) => entry.key === subRoute)
  const fromSettingsIndex = Boolean((state as { fromSettingsIndex?: boolean } | null)?.fromSettingsIndex)
  const [nestedMobileHeader, setNestedMobileHeader] = useState<{ title: string; onBack: () => void } | null>(null)

  useEffect(() => {
    setNestedMobileHeader(null)
  }, [subRoute])

  const handleMobileBackClick = () => {
    if (nestedMobileHeader) {
      nestedMobileHeader.onBack()
      return
    }
    if (fromSettingsIndex) {
      navigate('/settings')
    } else {
      navigate('/')
    }
  }

  return (
    <Container className="settings-page">
      <Navbar>
        <NavbarCenter style={{ borderRight: 'none' }}>{t('settings.title')}</NavbarCenter>
      </Navbar>
      <ContentContainer id="content-container">
        {runtimeCapabilities.android && isMobileIndex && (
          <MobileIndexContainer data-testid="mobile-settings-index">
            <MobileIndexHeader>{t('settings.title')}</MobileIndexHeader>
            <MobileIndexList>
              {mobileEntries.map(({ key, label, description, icon: Icon }) => (
                <MobileIndexItem
                  key={key}
                  type="button"
                  data-settings-entry={key}
                  onClick={() => navigate(`/settings/${key}`, { state: { fromSettingsIndex: true } })}>
                  <MobileIndexIcon>
                    <Icon size={20} />
                  </MobileIndexIcon>
                  <MobileIndexMeta>
                    <MobileIndexTitle>{label}</MobileIndexTitle>
                    <MobileIndexDescription>{description}</MobileIndexDescription>
                  </MobileIndexMeta>
                  <ChevronRight size={18} color="var(--color-text-3)" />
                </MobileIndexItem>
              ))}
            </MobileIndexList>
          </MobileIndexContainer>
        )}

        {runtimeCapabilities.android && !isMobileIndex && (
          <div className="mobile-detail-header">
            <Button
              type="text"
              className="mobile-back-btn"
              icon={<ArrowLeft size={18} />}
              onClick={handleMobileBackClick}>
              {t('common.back')}
            </Button>
            <div className="mobile-detail-title">
              {nestedMobileHeader?.title ?? activeEntry?.label ?? t('settings.title')}
            </div>
          </div>
        )}

        {!runtimeCapabilities.android && (
          <SettingMenus>
            <MenuItemLink to="/settings/provider">
              <MenuItem className={isRoute('/settings/provider')}>
                <Cloud size={18} />
                {t('settings.provider.title')}
              </MenuItem>
            </MenuItemLink>
            <MenuItemLink to="/settings/model">
              <MenuItem className={isRoute('/settings/model')}>
                <Package size={18} />
                {t('settings.model')}
              </MenuItem>
            </MenuItemLink>
            <Divider />
            <MenuItemLink to="/settings/general">
              <MenuItem className={isRoute('/settings/general')}>
                <Settings2 size={18} />
                {t('settings.general.label')}
              </MenuItem>
            </MenuItemLink>
            <MenuItemLink to="/settings/display">
              <MenuItem className={isRoute('/settings/display')}>
                <MonitorCog size={18} />
                {t('settings.display.title')}
              </MenuItem>
            </MenuItemLink>
            <MenuItemLink to="/settings/data">
              <MenuItem className={isRoute('/settings/data')}>
                <HardDrive size={18} />
                {t('settings.data.title')}
              </MenuItem>
            </MenuItemLink>
            <MenuItemLink to="/settings/quickphrase">
              <MenuItem className={isRoute('/settings/quickphrase')}>
                <Zap size={18} />
                {t('settings.quickPhrase.title')}
              </MenuItem>
            </MenuItemLink>
          </SettingMenus>
        )}

        {!isMobileIndex && (
          <SettingContent className="settings-content">
            <Suspense fallback={null}>
              <Routes>
                <Route path="provider" element={<ProviderList onMobileHeaderChange={setNestedMobileHeader} />} />
                <Route path="model" element={<ModelSettings />} />
                <Route path="reading" element={<MobileReadingSettings />} />
                <Route path="quickphrase" element={<QuickPhraseSettings />} />
                <Route path="general/*" element={<GeneralSettings />} />
                <Route path="display" element={<DisplaySettings />} />
                <Route path="data" element={<DataSettings />} />
                {!runtimeCapabilities.android && (
                  <Route path="*" element={<Navigate to="/settings/provider" replace />} />
                )}
              </Routes>
            </Suspense>
          </SettingContent>
        )}
      </ContentContainer>
    </Container>
  )
}

const Container = styled.div`
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
`

const ContentContainer = styled.div`
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: row;
  height: calc(var(--app-viewport-height, 100vh) - var(--navbar-height));
  padding: 1px 0;
`

const MobileIndexContainer = styled.div`
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  padding: 12px 14px 20px;
  gap: 12px;
`

const MobileIndexHeader = styled.h1`
  margin: 4px 2px 2px;
  font-size: 20px;
  font-weight: 700;
  color: var(--color-text);
`

const MobileIndexList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
`

const MobileIndexItem = styled.button`
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 60px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 0.5px solid var(--color-border);
  background: var(--color-background-soft);
  color: var(--color-text);
  text-align: left;
  font: inherit;
  cursor: pointer;

  &:active {
    background: var(--color-background-mute);
  }
`

const MobileIndexIcon = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: var(--color-background);
  color: var(--color-primary);
  flex-shrink: 0;
`

const MobileIndexMeta = styled.span`
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
`

const MobileIndexTitle = styled.span`
  font-size: 15px;
  font-weight: 600;
  color: var(--color-text);
`

const MobileIndexDescription = styled.span`
  font-size: 12px;
  color: var(--color-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const SettingMenus = styled(Scrollbar)`
  display: flex;
  flex-direction: column;
  min-width: var(--settings-width);
  border-right: 0.5px solid var(--color-border);
  padding: 10px;
  user-select: none;
  gap: 5px;
`

const MenuItemLink = styled(Link)`
  text-decoration: none;
  color: var(--color-text-1);
`

const MenuItem = styled.div`
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  width: 100%;
  min-width: 0;
  cursor: pointer;
  border-radius: var(--list-item-border-radius);
  font-weight: 500;
  transition: all 0.2s ease-in-out;
  border: 0.5px solid transparent;
  &:hover {
    background: var(--color-background-soft);
  }
  &.active {
    background: var(--color-background-soft);
    border: 0.5px solid var(--color-border);
  }
`

const SettingContent = styled.div`
  display: flex;
  height: 100%;
  flex: 1;
  min-width: 0;
`

const Divider = styled(AntDivider)`
  margin: 3px 0;
`

export default SettingsPage
