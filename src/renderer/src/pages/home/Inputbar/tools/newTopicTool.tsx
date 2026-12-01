import { ActionIconButton } from '@renderer/components/Buttons'
import { useShortcutDisplay } from '@renderer/hooks/useShortcuts'
import { defineTool, registerTool, TopicType } from '@renderer/pages/home/Inputbar/types'
import { Tooltip } from 'antd'
import { MessageSquareDiff } from 'lucide-react'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'

const NewTopicButton: FC<{ onClick: () => void }> = ({ onClick }) => {
  const { t } = useTranslation()
  const newTopicShortcut = useShortcutDisplay('new_topic')
  const title = t('chat.input.new_topic', { Command: newTopicShortcut })

  return (
    <Tooltip placement="top" title={title} mouseLeaveDelay={0} arrow>
      <ActionIconButton onClick={onClick} aria-label={title}>
        <MessageSquareDiff size={19} />
      </ActionIconButton>
    </Tooltip>
  )
}

const newTopicTool = defineTool({
  key: 'new_topic',
  label: (t) => t('chat.input.new_topic', { Command: '' }),

  visibleInScopes: [TopicType.Chat],

  dependencies: {
    actions: ['addNewTopic'] as const
  },

  render: ({ actions }) => <NewTopicButton onClick={actions.addNewTopic} />
})

// Register the tool
registerTool(newTopicTool)

export default newTopicTool
