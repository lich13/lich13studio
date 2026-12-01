import type { DropResult } from '@hello-pangea/dnd'
import { useLazyDnd } from '@renderer/components/DraggableList/useLazyDnd'
import { DeleteIcon } from '@renderer/components/Icons'
import { Box } from '@renderer/components/Layout'
import { TopView } from '@renderer/components/TopView'
import { useAssistants } from '@renderer/hooks/useAssistant'
import { useTags } from '@renderer/hooks/useTags'
import { runtimeCapabilities } from '@renderer/services/mobile/runtime'
import { Button, Empty, Modal } from 'antd'
import isEmpty from 'lodash/isEmpty'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

interface ShowParams {
  title: string
}

interface Props extends ShowParams {
  resolve: (data: any) => void
}

const PopupContainer: React.FC<Props> = ({ title, resolve }) => {
  const [open, setOpen] = useState(true)
  const { allTags, getAssistantsByTag, updateTagsOrder } = useTags()
  const { assistants, updateAssistants } = useAssistants()
  const { t } = useTranslation()
  const [tags, setTags] = useState(allTags)
  const dnd = useLazyDnd()

  const onOk = () => {
    setOpen(false)
  }

  const onCancel = () => {
    setOpen(false)
  }

  const onClose = () => {
    resolve({})
  }

  const onDelete = (removedTag: string) => {
    window.modal.confirm({
      title: t('assistants.tags.deleteConfirm'),
      centered: true,
      onOk: () => {
        const relatedAssistants = getAssistantsByTag(removedTag)
        if (!isEmpty(relatedAssistants)) {
          updateAssistants(
            assistants.map((assistant) => {
              const findedAssitant = relatedAssistants.find((_assistant) => _assistant.id === assistant.id)
              return findedAssitant ? { ...findedAssitant, tags: [] } : assistant
            })
          )
        }
        const newTags = tags.filter((tag) => tag !== removedTag)
        setTags(newTags)
        updateTagsOrder(newTags)
      }
    })
  }

  const moveTag = (fromIndex: number, toIndex: number) => {
    if (toIndex < 0 || toIndex >= tags.length || fromIndex === toIndex) return
    const items = Array.from(tags)
    const [reorderedItem] = items.splice(fromIndex, 1)
    items.splice(toIndex, 0, reorderedItem)
    setTags(items)
    updateTagsOrder(items)
  }

  const handleDragEnd = (result: DropResult) => {
    if (!result.destination) return
    moveTag(result.source.index, result.destination.index)
  }

  AssistantTagsPopup.hide = onCancel

  return (
    <Modal
      title={title}
      open={open}
      onOk={onOk}
      onCancel={onCancel}
      afterClose={onClose}
      footer={null}
      transitionName="animation-move-down"
      centered>
      <Container>
        {tags.length > 0 ? (
          dnd ? (
            <dnd.DragDropContext onDragEnd={handleDragEnd}>
              <dnd.Droppable droppableId="tags">
                {(provided) => (
                  <div {...provided.droppableProps} ref={provided.innerRef}>
                    {tags.map((tag, index) => (
                      <dnd.Draggable key={tag} draggableId={tag} index={index}>
                        {(provided) => (
                          <TagItem ref={provided.innerRef} {...provided.draggableProps} {...provided.dragHandleProps}>
                            <Box mr={8}>{tag}</Box>
                            <Button
                              type="text"
                              icon={<DeleteIcon size={16} className="lucide-custom" />}
                              danger
                              onClick={(e) => {
                                e.stopPropagation()
                                onDelete(tag)
                              }}
                            />
                          </TagItem>
                        )}
                      </dnd.Draggable>
                    ))}
                    {provided.placeholder}
                  </div>
                )}
              </dnd.Droppable>
            </dnd.DragDropContext>
          ) : (
            <div>
              {tags.map((tag, index) => (
                <TagItem key={tag}>
                  <Box mr={8}>{tag}</Box>
                  <TagActions>
                    {runtimeCapabilities.android && (
                      <>
                        <Button
                          type="text"
                          size="small"
                          aria-label={t('mobile.sort.moveUp')}
                          disabled={index === 0}
                          icon={<ArrowUp size={15} />}
                          onClick={(e) => {
                            e.stopPropagation()
                            moveTag(index, index - 1)
                          }}
                        />
                        <Button
                          type="text"
                          size="small"
                          aria-label={t('mobile.sort.moveDown')}
                          disabled={index === tags.length - 1}
                          icon={<ArrowDown size={15} />}
                          onClick={(e) => {
                            e.stopPropagation()
                            moveTag(index, index + 1)
                          }}
                        />
                      </>
                    )}
                    <Button
                      type="text"
                      icon={<DeleteIcon size={16} className="lucide-custom" />}
                      danger
                      onClick={(e) => {
                        e.stopPropagation()
                        onDelete(tag)
                      }}
                    />
                  </TagActions>
                </TagItem>
              ))}
            </div>
          )
        ) : (
          <Empty description="" />
        )}
      </Container>
    </Modal>
  )
}

const TagActions = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
`

const Container = styled.div`
  padding: 12px 0;
  height: 50vh;
  overflow-y: auto;
  &::-webkit-scrollbar {
    display: none;
  }
`

const TagItem = styled.div`
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  padding: 8px;
  border-radius: 8px;
  user-select: none;
  background-color: var(--color-background-soft);
  margin-bottom: 8px;
`

const TopViewKey = 'AssistantTagsPopup'

export default class AssistantTagsPopup {
  static topviewId = 0
  static hide() {
    TopView.hide(TopViewKey)
  }
  static show(props: ShowParams) {
    return new Promise<any>((resolve) => {
      const finish = (v: any = {}) => {
        resolve(v)
        TopView.hide(TopViewKey)
      }
      TopView.show(<PopupContainer {...props} resolve={finish} />, TopViewKey, () => finish({}))
    })
  }
}
