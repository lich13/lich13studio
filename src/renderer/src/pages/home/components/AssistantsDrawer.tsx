import { MobileDrawer } from '@renderer/components/mobile'
import { TopView } from '@renderer/components/TopView'
import { isMac } from '@renderer/config/constant'
import { useTimer } from '@renderer/hooks/useTimer'
import { runtimeCapabilities } from '@renderer/services/mobile/runtime'
import type { Assistant, Topic } from '@renderer/types'
import { Drawer } from 'antd'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'

import HomeTabs from '../Tabs'

interface ShowParams {
  activeAssistant: Assistant
  setActiveAssistant: (assistant: Assistant) => void
  activeTopic: Topic
  setActiveTopic: (topic: Topic) => void
}

interface Props extends ShowParams {
  resolve: (data: any) => void
}

const TopViewKey = 'AssistantsDrawer'

const PopupContainer: React.FC<Props> = ({
  activeAssistant,
  setActiveAssistant,
  activeTopic,
  setActiveTopic,
  resolve
}) => {
  const { t } = useTranslation()
  const [open, setOpen] = useState(true)
  const { setTimeoutTimer } = useTimer()

  const onClose = useCallback(() => {
    setOpen(false)
    if (runtimeCapabilities.android) {
      resolve({})
    } else {
      setTimeoutTimer('onClose', resolve, 300)
    }
  }, [resolve, setTimeoutTimer])

  AssistantsDrawer.hide = onClose

  const tabsElement = (
    <HomeTabs
      activeAssistant={activeAssistant}
      activeTopic={activeTopic}
      forceToSeeAllTab={runtimeCapabilities.android}
      style={runtimeCapabilities.android ? { height: '100%', width: '100%' } : undefined}
      setActiveAssistant={(assistant) => {
        setActiveAssistant(assistant)
        onClose()
      }}
      setActiveTopic={(topic) => {
        setActiveTopic(topic)
        onClose()
      }}
      position="left"
    />
  )

  if (runtimeCapabilities.android) {
    return (
      <MobileDrawer
        open={open}
        title={t('mobile.drawerTitle')}
        onClose={onClose}
        disableBackHandler
        testId="assistants-mobile-drawer">
        {tabsElement}
      </MobileDrawer>
    )
  }

  return (
    <Drawer
      title={null}
      closable={false}
      height="var(--app-viewport-height)"
      placement="left"
      open={open}
      onClose={onClose}
      style={{ width: 'var(--assistants-width)' }}
      styles={{
        header: { display: 'none' },
        body: {
          display: 'flex',
          padding: 0,
          paddingTop: isMac ? 'var(--navbar-height)' : 0,
          height: 'calc(var(--app-viewport-height) - var(--navbar-height))',
          overflow: 'hidden',
          backgroundColor: 'var(--color-background-opacity)'
        },
        wrapper: {
          width: 'var(--assistants-width)'
        }
      }}>
      {tabsElement}
    </Drawer>
  )
}

export default class AssistantsDrawer {
  static topviewId = 0
  static hide() {
    TopView.hide(TopViewKey)
  }
  static show(props: ShowParams) {
    return new Promise<any>((resolve) => {
      let settled = false
      const finish = (v: any = {}) => {
        if (settled) return
        settled = true
        resolve(v)
        TopView.hide(TopViewKey)
      }
      TopView.show(<PopupContainer {...props} resolve={finish} />, TopViewKey, () => finish({}))
    })
  }
}
