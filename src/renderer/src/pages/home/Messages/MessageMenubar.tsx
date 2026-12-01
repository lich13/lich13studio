import { loggerService } from '@logger'
import { CopyIcon, DeleteIcon, EditIcon, RefreshIcon } from '@renderer/components/Icons'
import { MobileActionSheet, type MobileActionSheetItem } from '@renderer/components/mobile'
import { isEmbeddingModel, isRerankModel, isVisionModel } from '@renderer/config/models'
import type { MessageMenubarButtonId } from '@renderer/config/registry/messageMenubar'
import { getMessageMenubarConfig } from '@renderer/config/registry/messageMenubar'
import { useMessageEditing } from '@renderer/context/MessageEditingContext'
import { useMultiSelectActions } from '@renderer/hooks/useChatContext'
import { useMessageOperations } from '@renderer/hooks/useMessageOperations'
import { useMessageStyle, useSetting } from '@renderer/hooks/useSettings'
import { useTemporaryValue } from '@renderer/hooks/useTemporaryValue'
import { EVENT_NAMES, EventEmitter } from '@renderer/services/EventService'
import { getMessageTitle } from '@renderer/services/MessagesService'
import { runtimeCapabilities } from '@renderer/services/mobile/runtime'
import store from '@renderer/store'
import { messageBlocksSelectors } from '@renderer/store/messageBlock'
import { selectMessagesForTopic } from '@renderer/store/newMessage'
import type { Assistant, Model, Topic } from '@renderer/types'
import { type Message, MessageBlockType } from '@renderer/types/newMessage'
import { classNames } from '@renderer/utils'
import { copyMessageAsPlainText } from '@renderer/utils/copy'
import { removeTrailingDoubleSpaces } from '@renderer/utils/markdown'
import { findMainTextBlocks, getMainTextContent } from '@renderer/utils/messageUtils/find'
import type { MenuProps } from 'antd'
import { Dropdown, Popconfirm, Tooltip } from 'antd'
import dayjs from 'dayjs'
import type { TFunction } from 'i18next'
import { AtSign, Check, FilePenLine, ListChecks, Menu, Save, Split, ThumbsUp, Upload } from 'lucide-react'
import type { Dispatch, FC, ReactNode, SetStateAction } from 'react'
import { Fragment, memo, useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import MessageTokens from './MessageTokens'

interface Props {
  message: Message
  assistant: Assistant
  topic: Topic
  model?: Model
  index?: number
  isGrouped?: boolean
  isLastMessage: boolean
  isAssistantMessage: boolean
  messageContainerRef: React.RefObject<HTMLDivElement>
  setModel: (model: Model) => void
  onUpdateUseful?: (msgId: string) => void
}

const logger = loggerService.withContext('MessageMenubar')

type MessageOperationsHandlers = ReturnType<typeof useMessageOperations>

type MessageMenubarButtonContext = {
  assistant: Assistant
  confirmDeleteMessage: boolean
  confirmRegenerateMessage: boolean
  copied: boolean
  deleteMessage: MessageOperationsHandlers['deleteMessage']
  dropdownRootAllowKeys?: string[]
  handleResendUserMessage: (messageUpdate?: Message) => Promise<void>
  isAssistantMessage: boolean
  isBubbleStyle: boolean
  isGrouped?: boolean
  isLastMessage: boolean
  isUserMessage: boolean
  message: Message
  onCopy: (e: React.MouseEvent) => void
  onEdit: () => void | Promise<void>
  onMentionModel: (e: React.MouseEvent) => void | Promise<void>
  onNewBranch: () => void | Promise<void>
  onRegenerate: (e?: React.MouseEvent) => void | Promise<void>
  onUseful: (e: React.MouseEvent) => void
  setShowDeleteTooltip: Dispatch<SetStateAction<boolean>>
  showDeleteTooltip: boolean
  softHoverBg: boolean
  t: TFunction
  toggleMultiSelectMode: (value: boolean) => void
  topicName?: string
}

type MessageMenubarButtonRenderer = (ctx: MessageMenubarButtonContext) => ReactNode | null

interface MoreMenuDropdownProps {
  dropdownRootAllowKeys?: string[]
  message: Message
  onEdit: () => void | Promise<void>
  onNewBranch: () => void | Promise<void>
  softHoverBg: boolean
  t: TFunction
  toggleMultiSelectMode: (value: boolean) => void
  topicName?: string
}

const MoreMenuDropdown: FC<MoreMenuDropdownProps> = memo(
  ({ dropdownRootAllowKeys, message, onEdit, onNewBranch, softHoverBg, t, toggleMultiSelectMode, topicName }) => {
    const [open, setOpen] = useState(false)
    const exportMenuOptions = useSetting('exportMenuOptions')

    const items = useMemo(() => {
      if (!open) {
        return []
      }
      const isEditable = findMainTextBlocks(message).length > 0
      const allItems: MenuProps['items'] = [
        ...(isEditable
          ? [
              {
                label: t('common.edit'),
                key: 'edit',
                icon: <FilePenLine size={15} />,
                onClick: onEdit
              }
            ]
          : []),
        {
          label: t('chat.message.new.branch.label'),
          key: 'new-branch',
          icon: <Split size={15} />,
          onClick: onNewBranch
        },
        {
          label: t('chat.multiple.select.label'),
          key: 'multi-select',
          icon: <ListChecks size={15} />,
          onClick: () => {
            toggleMultiSelectMode(true)
          }
        },
        {
          label: t('chat.save.label'),
          key: 'save',
          icon: <Save size={15} />,
          children: [
            {
              label: t('chat.save.file.title'),
              key: 'file',
              onClick: () => {
                const fileName = dayjs(message.createdAt).format('YYYYMMDDHHmm') + '.md'
                void window.api.file.save(fileName, getMainTextContent(message))
              }
            }
          ]
        },
        {
          label: t('chat.topics.export.title'),
          key: 'export',
          icon: <Upload size={15} />,
          children: [
            exportMenuOptions.plain_text && {
              label: t('chat.topics.copy.plain_text'),
              key: 'copy_message_plain_text',
              onClick: () => copyMessageAsPlainText(message)
            },
            exportMenuOptions.markdown && {
              label: t('chat.topics.export.md.label'),
              key: 'markdown',
              onClick: async () => {
                const { exportMessageAsMarkdown } = await import('@renderer/utils/export')
                await exportMessageAsMarkdown(message)
              }
            },
            exportMenuOptions.markdown_reason && {
              label: t('chat.topics.export.md.reason'),
              key: 'markdown_reason',
              onClick: async () => {
                const { exportMessageAsMarkdown } = await import('@renderer/utils/export')
                await exportMessageAsMarkdown(message, true)
              }
            },
            exportMenuOptions.docx && {
              label: t('chat.topics.export.word'),
              key: 'word',
              onClick: async () => {
                const { messageToMarkdown } = await import('@renderer/utils/export')
                const markdown = messageToMarkdown(message)
                const title = await getMessageTitle(message)
                void window.api.export.toWord(markdown, title)
              }
            },
            exportMenuOptions.obsidian && {
              label: t('chat.topics.export.obsidian'),
              key: 'obsidian',
              onClick: async () => {
                const title = topicName?.replace(/\\/g, '_') || 'Untitled'
                const { default: ObsidianExportPopup } = await import('@renderer/components/Popups/ObsidianExportPopup')
                await ObsidianExportPopup.show({ title, message, processingMethod: '1' })
              }
            }
          ].filter(Boolean)
        }
      ].filter(Boolean)

      if (!dropdownRootAllowKeys || dropdownRootAllowKeys.length === 0) {
        return allItems
      }

      const allowSet = new Set(dropdownRootAllowKeys)
      return allItems.filter((item) => {
        if (!item || typeof item !== 'object') {
          return false
        }
        if ('type' in item && item.type === 'divider') {
          return false
        }
        if ('key' in item && item.key) {
          return allowSet.has(String(item.key))
        }
        return false
      })
    }, [
      open,
      dropdownRootAllowKeys,
      exportMenuOptions.docx,
      exportMenuOptions.markdown,
      exportMenuOptions.markdown_reason,
      exportMenuOptions.obsidian,
      exportMenuOptions.plain_text,
      message,
      onEdit,
      onNewBranch,
      t,
      toggleMultiSelectMode,
      topicName
    ])

    const handleOpenMobileSheet = (e: React.MouseEvent) => {
      e.stopPropagation()
      const isEditable = findMainTextBlocks(message).length > 0
      const allowSet = dropdownRootAllowKeys?.length ? new Set(dropdownRootAllowKeys) : null
      const allow = (key: string) => !allowSet || allowSet.has(key)

      const sheetItems: MobileActionSheetItem[] = [
        ...(isEditable && allow('edit')
          ? [
              {
                key: 'edit',
                label: t('common.edit'),
                icon: <FilePenLine size={18} />,
                onClick: onEdit
              }
            ]
          : []),
        ...(allow('new-branch')
          ? [
              {
                key: 'new-branch',
                label: t('chat.message.new.branch.label'),
                icon: <Split size={18} />,
                onClick: onNewBranch
              }
            ]
          : []),
        ...(allow('multi-select')
          ? [
              {
                key: 'multi-select',
                label: t('chat.multiple.select.label'),
                icon: <ListChecks size={18} />,
                onClick: () => toggleMultiSelectMode(true)
              }
            ]
          : []),
        ...(allow('save')
          ? [
              {
                key: 'save-file',
                label: t('chat.save.file.title'),
                icon: <Save size={18} />,
                onClick: () => {
                  const fileName = dayjs(message.createdAt).format('YYYYMMDDHHmm') + '.md'
                  void window.api.file.save(fileName, getMainTextContent(message))
                }
              }
            ]
          : []),
        ...(allow('export') && exportMenuOptions.plain_text
          ? [
              {
                key: 'copy-plain-text',
                label: t('chat.topics.copy.plain_text'),
                icon: <CopyIcon size={18} />,
                onClick: () => copyMessageAsPlainText(message)
              }
            ]
          : []),
        ...(allow('export') && exportMenuOptions.markdown
          ? [
              {
                key: 'export-markdown',
                label: t('chat.topics.export.md.label'),
                icon: <Upload size={18} />,
                onClick: async () => {
                  const { exportMessageAsMarkdown } = await import('@renderer/utils/export')
                  await exportMessageAsMarkdown(message)
                }
              }
            ]
          : []),
        ...(allow('export') && exportMenuOptions.markdown_reason
          ? [
              {
                key: 'export-markdown-reason',
                label: t('chat.topics.export.md.reason'),
                icon: <Upload size={18} />,
                onClick: async () => {
                  const { exportMessageAsMarkdown } = await import('@renderer/utils/export')
                  await exportMessageAsMarkdown(message, true)
                }
              }
            ]
          : []),
        ...(allow('export') && exportMenuOptions.docx
          ? [
              {
                key: 'export-word',
                label: t('chat.topics.export.word'),
                icon: <Upload size={18} />,
                onClick: async () => {
                  const { messageToMarkdown } = await import('@renderer/utils/export')
                  const markdown = messageToMarkdown(message)
                  const title = await getMessageTitle(message)
                  void window.api.export.toWord(markdown, title)
                }
              }
            ]
          : [])
      ]

      void MobileActionSheet.show({
        title: t('common.more'),
        items: sheetItems
      })
    }

    if (runtimeCapabilities.android) {
      return (
        <ActionButton
          aria-label={t('common.more')}
          className="message-action-button"
          onClick={handleOpenMobileSheet}
          $softHoverBg={softHoverBg}>
          <Menu size={16} />
        </ActionButton>
      )
    }

    return (
      <Dropdown
        open={open}
        onOpenChange={setOpen}
        menu={{ items, onClick: (e) => e.domEvent.stopPropagation() }}
        trigger={['click']}
        placement="topRight">
        <ActionButton
          aria-label={t('common.more')}
          className="message-action-button"
          onClick={(e) => e.stopPropagation()}
          $softHoverBg={softHoverBg}>
          <Menu size={15} />
        </ActionButton>
      </Dropdown>
    )
  }
)
MoreMenuDropdown.displayName = 'MoreMenuDropdown'

const MessageMenubar: FC<Props> = (props) => {
  const { message, index, isGrouped, isLastMessage, isAssistantMessage, assistant, topic, model, onUpdateUseful } =
    props
  const { t } = useTranslation()
  const { toggleMultiSelectMode } = useMultiSelectActions()
  const [copied, setCopied] = useTemporaryValue(false, 2000)
  const [showDeleteTooltip, setShowDeleteTooltip] = useState(false)
  const { deleteMessage, resendMessage, regenerateAssistantMessage, appendAssistantResponse } =
    useMessageOperations(topic)

  const { isBubbleStyle } = useMessageStyle()
  const confirmDeleteMessage = useSetting('confirmDeleteMessage')
  const confirmRegenerateMessage = useSetting('confirmRegenerateMessage')

  const isUserMessage = message.role === 'user'

  const onCopy = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation()

      const currentMessageId = message.id
      const latestMessageEntity = store.getState().messages.entities[currentMessageId]
      const contentToCopy = latestMessageEntity ? getMainTextContent(latestMessageEntity) : getMainTextContent(message)

      void navigator.clipboard.writeText(removeTrailingDoubleSpaces(contentToCopy.trimStart()))

      window.toast.success(t('message.copied'))
      setCopied(true)
    },
    [message, setCopied, t]
  )

  const onNewBranch = useCallback(async () => {
    void EventEmitter.emit(EVENT_NAMES.NEW_BRANCH, index)
    window.toast.success(t('chat.message.new.branch.created'))
  }, [index, t])

  const handleResendUserMessage = useCallback(
    async (messageUpdate?: Message) => {
      await resendMessage(messageUpdate ?? message, assistant)
    },
    [assistant, message, resendMessage]
  )

  const { startEditing } = useMessageEditing()

  const onEdit = useCallback(async () => {
    startEditing(message.id)
  }, [message.id, startEditing])

  const { buttonIds, dropdownRootAllowKeys } = getMessageMenubarConfig()

  const onRegenerate = useCallback(
    async (e?: React.MouseEvent) => {
      e?.stopPropagation?.()
      void regenerateAssistantMessage(message, assistant)
    },
    [assistant, message, regenerateAssistantMessage]
  )

  const onMentionModel = useCallback(
    async (e: React.MouseEvent) => {
      e.stopPropagation()
      const defaultFilter = (m: Model) => !isEmbeddingModel(m) && !isRerankModel(m)
      let modelFilter = defaultFilter

      if (isAssistantMessage) {
        const state = store.getState()
        const topicMessages: Message[] = selectMessagesForTopic(state, topic.id)
        const relatedUserMessage = topicMessages.find((msg) => msg.role === 'user' && message.askId === msg.id)
        if (relatedUserMessage) {
          const hasImageBlock = relatedUserMessage.blocks.some((msgBlockId) => {
            const block = messageBlocksSelectors.selectById(state, msgBlockId)
            return block?.type === MessageBlockType.IMAGE
          })
          if (hasImageBlock) {
            modelFilter = (m: Model) => isVisionModel(m) && defaultFilter(m)
          }
        }
      }

      const { SelectChatModelPopup } = await import('@renderer/components/Popups/SelectModelPopup')
      const selectedModel = await SelectChatModelPopup.show({ model, filter: modelFilter })
      if (!selectedModel) return
      void appendAssistantResponse(message, selectedModel, { ...assistant, model: selectedModel })
    },
    [appendAssistantResponse, assistant, isAssistantMessage, message, model, topic.id]
  )

  const onUseful = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation()
      onUpdateUseful?.(message.id)
    },
    [message.id, onUpdateUseful]
  )

  const softHoverBg = isBubbleStyle && !isLastMessage
  const showMessageTokens = !isBubbleStyle
  const isUserBubbleStyleMessage = isBubbleStyle && isUserMessage

  const buttonContext: MessageMenubarButtonContext = {
    assistant,
    confirmDeleteMessage,
    confirmRegenerateMessage,
    copied,
    deleteMessage,
    dropdownRootAllowKeys,
    handleResendUserMessage,
    isAssistantMessage,
    isBubbleStyle,
    isGrouped,
    isLastMessage,
    isUserMessage,
    message,
    onCopy,
    onEdit,
    onMentionModel,
    onNewBranch,
    onRegenerate,
    onUseful,
    setShowDeleteTooltip,
    showDeleteTooltip,
    softHoverBg,
    t,
    toggleMultiSelectMode,
    topicName: topic.name
  }

  return (
    <>
      {showMessageTokens && <MessageTokens message={message} />}
      <MenusBar
        className={classNames({ menubar: true, show: isLastMessage, 'user-bubble-style': isUserBubbleStyleMessage })}>
        {buttonIds.map((buttonId) => {
          const renderFn = buttonRenderers[buttonId]
          if (!renderFn) {
            logger.warn(`No renderer registered for MessageMenubar button id: ${buttonId}`)
            return null
          }
          const element = renderFn(buttonContext)
          if (!element) {
            return null
          }
          return <Fragment key={buttonId}>{element}</Fragment>
        })}
      </MenusBar>
    </>
  )
}

const MenusBar = styled.div`
  display: flex;
  flex-direction: row;
  justify-content: flex-end;
  align-items: center;
  gap: 8px;

  &.user-bubble-style {
    margin-top: 5px;
  }
`

const ActionButton = styled.button.attrs({ type: 'button' })<{ $softHoverBg?: boolean }>`
  cursor: pointer;
  border: none;
  background: transparent;
  padding: 0;
  border-radius: 8px;
  display: flex;
  flex-direction: row;
  justify-content: center;
  align-items: center;
  width: 26px;
  height: 26px;
  html[data-runtime='android'] & {
    width: 40px;
    height: 40px;
    border-radius: 10px;
  }
  transition: all 0.2s ease;
  &:hover {
    background-color: ${(props) =>
      props.$softHoverBg ? 'var(--color-background-soft)' : 'var(--color-background-mute)'};
    color: var(--color-text-1);
    .anticon,
    .lucide {
      color: var(--color-text-1);
    }
  }
  .anticon {
    cursor: pointer;
    font-size: 14px;
    color: var(--color-icon);
  }
`

const buttonRenderers: Record<MessageMenubarButtonId, MessageMenubarButtonRenderer> = {
  'user-regenerate': ({
    message,
    confirmRegenerateMessage,
    handleResendUserMessage,
    setShowDeleteTooltip,
    t,
    isBubbleStyle
  }) => {
    if (message.role !== 'user') {
      return null
    }

    if (confirmRegenerateMessage) {
      return (
        <Popconfirm
          title={t('message.regenerate.confirm')}
          okButtonProps={{ danger: true }}
          onConfirm={() => handleResendUserMessage()}
          onOpenChange={(open) => open && setShowDeleteTooltip(false)}>
          <Tooltip title={t('common.regenerate')} mouseEnterDelay={0.8}>
            <ActionButton
              aria-label={t('common.regenerate')}
              className="message-action-button"
              onClick={(e) => e.stopPropagation()}
              $softHoverBg={isBubbleStyle}>
              <RefreshIcon size={15} />
            </ActionButton>
          </Tooltip>
        </Popconfirm>
      )
    }

    return (
      <Tooltip title={t('common.regenerate')} mouseEnterDelay={0.8}>
        <ActionButton
          aria-label={t('common.regenerate')}
          className="message-action-button"
          onClick={() => handleResendUserMessage()}
          $softHoverBg={isBubbleStyle}>
          <RefreshIcon size={15} />
        </ActionButton>
      </Tooltip>
    )
  },
  'user-edit': ({ message, onEdit, softHoverBg, t }) => {
    if (message.role !== 'user') {
      return null
    }

    return (
      <Tooltip title={t('common.edit')} mouseEnterDelay={0.8}>
        <ActionButton
          aria-label={t('common.edit')}
          className="message-action-button"
          onClick={onEdit}
          $softHoverBg={softHoverBg}>
          <EditIcon size={15} />
        </ActionButton>
      </Tooltip>
    )
  },
  copy: ({ onCopy, softHoverBg, copied, t }) => (
    <Tooltip title={t('common.copy')} mouseEnterDelay={0.8}>
      <ActionButton
        aria-label={t('common.copy')}
        className="message-action-button"
        onClick={onCopy}
        $softHoverBg={softHoverBg}>
        {!copied && <CopyIcon size={15} />}
        {copied && <Check size={15} color="var(--color-primary)" />}
      </ActionButton>
    </Tooltip>
  ),
  'assistant-regenerate': ({
    isAssistantMessage,
    confirmRegenerateMessage,
    onRegenerate,
    setShowDeleteTooltip,
    softHoverBg,
    t
  }) => {
    if (!isAssistantMessage) {
      return null
    }

    if (confirmRegenerateMessage) {
      return (
        <Popconfirm
          title={t('message.regenerate.confirm')}
          okButtonProps={{ danger: true }}
          onConfirm={() => onRegenerate()}
          onOpenChange={(open) => open && setShowDeleteTooltip(false)}>
          <Tooltip title={t('common.regenerate')} mouseEnterDelay={0.8}>
            <ActionButton
              aria-label={t('common.regenerate')}
              className="message-action-button"
              onClick={(e) => e.stopPropagation()}
              $softHoverBg={softHoverBg}>
              <RefreshIcon size={15} />
            </ActionButton>
          </Tooltip>
        </Popconfirm>
      )
    }

    return (
      <Tooltip title={t('common.regenerate')} mouseEnterDelay={0.8}>
        <ActionButton
          aria-label={t('common.regenerate')}
          className="message-action-button"
          onClick={onRegenerate}
          $softHoverBg={softHoverBg}>
          <RefreshIcon size={15} />
        </ActionButton>
      </Tooltip>
    )
  },
  'assistant-mention-model': ({ isAssistantMessage, onMentionModel, softHoverBg, t }) => {
    if (!isAssistantMessage) {
      return null
    }

    return (
      <Tooltip title={t('message.mention.title')} mouseEnterDelay={0.8}>
        <ActionButton
          aria-label={t('message.mention.title')}
          className="message-action-button"
          onClick={onMentionModel}
          $softHoverBg={softHoverBg}>
          <AtSign size={15} />
        </ActionButton>
      </Tooltip>
    )
  },
  useful: ({ isAssistantMessage, isGrouped, onUseful, softHoverBg, message, t }) => {
    if (!isAssistantMessage || !isGrouped) {
      return null
    }

    return (
      <Tooltip title={t('chat.message.useful.label')} mouseEnterDelay={0.8}>
        <ActionButton
          aria-label={t('chat.message.useful.label')}
          className="message-action-button"
          onClick={onUseful}
          $softHoverBg={softHoverBg}>
          {message.useful ? <ThumbsUp size={15} fill="var(--color-primary)" strokeWidth={0} /> : <ThumbsUp size={15} />}
        </ActionButton>
      </Tooltip>
    )
  },
  delete: ({
    confirmDeleteMessage,
    deleteMessage,
    message,
    setShowDeleteTooltip,
    showDeleteTooltip,
    softHoverBg,
    t
  }) => {
    const handleDeleteMessage = async () => {
      await deleteMessage(message.id)
    }

    if (confirmDeleteMessage) {
      return (
        <Popconfirm
          title={t('message.message.delete.content')}
          okButtonProps={{ danger: true }}
          onConfirm={async () => await handleDeleteMessage()}
          onOpenChange={(open) => open && setShowDeleteTooltip(false)}>
          <Tooltip
            title={t('common.delete')}
            mouseEnterDelay={1}
            open={showDeleteTooltip}
            onOpenChange={setShowDeleteTooltip}>
            <ActionButton
              aria-label={t('common.delete')}
              className="message-action-button"
              onClick={(e) => e.stopPropagation()}
              $softHoverBg={softHoverBg}>
              <DeleteIcon size={15} />
            </ActionButton>
          </Tooltip>
        </Popconfirm>
      )
    }

    return (
      <Tooltip
        title={t('common.delete')}
        mouseEnterDelay={1}
        open={showDeleteTooltip}
        onOpenChange={setShowDeleteTooltip}>
        <ActionButton
          aria-label={t('common.delete')}
          className="message-action-button"
          onClick={async (e) => {
            e.stopPropagation()
            await handleDeleteMessage()
          }}
          $softHoverBg={softHoverBg}>
          <DeleteIcon size={15} />
        </ActionButton>
      </Tooltip>
    )
  },
  'more-menu': ({
    isUserMessage,
    dropdownRootAllowKeys,
    message,
    onEdit,
    onNewBranch,
    softHoverBg,
    t,
    toggleMultiSelectMode,
    topicName
  }) => {
    if (isUserMessage) {
      return null
    }

    return (
      <MoreMenuDropdown
        dropdownRootAllowKeys={dropdownRootAllowKeys}
        message={message}
        onEdit={onEdit}
        onNewBranch={onNewBranch}
        softHoverBg={softHoverBg}
        t={t}
        toggleMultiSelectMode={toggleMultiSelectMode}
        topicName={topicName}
      />
    )
  }
}

export default memo(MessageMenubar)
