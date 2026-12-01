import '@renderer/pages/home/Inputbar/tools'

import type { DropResult } from '@hello-pangea/dnd'
import { useLazyDnd } from '@renderer/components/DraggableList/useLazyDnd'
import { MobileComposerToolsSheet } from '@renderer/components/mobile'
import type { QuickPanelListItem, QuickPanelReservedSymbol } from '@renderer/components/QuickPanel'
import { useQuickPanel } from '@renderer/components/QuickPanel'
import { useInputbarTools } from '@renderer/pages/home/Inputbar/context/InputbarToolsProvider'
import type {
  InputbarScope,
  ToolActionKey,
  ToolActionMap,
  ToolContext,
  ToolDefinition,
  ToolOrderConfig,
  ToolQuickPanelApi,
  ToolRenderContext,
  ToolStateKey,
  ToolStateMap
} from '@renderer/pages/home/Inputbar/types'
import { getToolsForScope } from '@renderer/pages/home/Inputbar/types'
import { runtimeCapabilities } from '@renderer/services/mobile/runtime'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import { selectToolOrderForScope, setToolOrder } from '@renderer/store/inputTools'
import type { Assistant, Model } from '@renderer/types'
import type { InputBarToolType } from '@renderer/types/chat'
import { Dropdown } from 'antd'
import type { ItemType } from 'antd/es/menu/interface'
import { Check, Plus } from 'lucide-react'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

export interface InputbarToolsNewProps {
  scope: InputbarScope
  assistant: Assistant
  model: Model
  session?: ToolContext['session']
}

interface ToolConfig {
  key: InputBarToolType
  label: string
  tool: ToolDefinition
  visible: boolean
}

const DraggablePortal = ({ children, isDragging }: { children: React.ReactNode; isDragging: boolean }) => {
  return isDragging ? createPortal(children, document.body) : children
}

const NOOP_QUICK_PANEL_API: ToolQuickPanelApi = {
  registerRootMenu: () => () => {},
  registerTrigger: () => () => {}
}

const InputbarTools = ({ scope, assistant, model, session }: InputbarToolsNewProps) => {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const toolsContext = useInputbarTools()
  const quickPanelContext = useQuickPanel()
  const dnd = useLazyDnd()
  const toolsContainerRef = useRef<HTMLDivElement>(null)
  const quickPanelApiCacheRef = useRef(new Map<string, ToolQuickPanelApi>())

  const getQuickPanelApiForTool = useCallback(
    (toolKey: string): ToolQuickPanelApi => {
      const cache = quickPanelApiCacheRef.current

      if (!cache.has(toolKey)) {
        cache.set(toolKey, {
          registerRootMenu: (entries: QuickPanelListItem[]) =>
            toolsContext.toolsRegistry.registerRootMenu(toolKey, entries),
          registerTrigger: (symbol: QuickPanelReservedSymbol, handler: (payload?: unknown) => void) =>
            toolsContext.toolsRegistry.registerTrigger(toolKey, symbol, handler)
        })
      }

      return cache.get(toolKey)!
    },
    [toolsContext.toolsRegistry]
  )

  const reduxToolOrder = useAppSelector((state) => selectToolOrderForScope(state))
  const [targetTool, setTargetTool] = useState<ToolConfig | null>(null)
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false)

  // Get tools for current scope
  const availableTools = useMemo(() => {
    return getToolsForScope(scope, { assistant, model, session })
  }, [scope, assistant, model, session])

  // Get tool order for current scope
  const toolOrder = useMemo(() => {
    return reduxToolOrder
  }, [reduxToolOrder])

  // Build render context for tools
  const buildRenderContext = useCallback(
    <S extends readonly ToolStateKey[], A extends readonly ToolActionKey[]>(
      tool: ToolDefinition<S, A>,
      decorative = false
    ): ToolRenderContext<S, A> => {
      const deps = tool.dependencies
      // 为工具提供完整的 QuickPanel API（注册 + 控制面板）
      const quickPanel = decorative ? NOOP_QUICK_PANEL_API : getQuickPanelApiForTool(tool.key)

      const state = (deps?.state || ([] as unknown as S)).reduce(
        (acc, key) => {
          acc[key] = toolsContext[key]
          return acc
        },
        {} as Pick<ToolStateMap, S[number]>
      )

      const actions = (deps?.actions || ([] as unknown as A)).reduce(
        (acc, key) => {
          const actionValue = toolsContext[key]
          if (actionValue) {
            acc[key] = actionValue
          }
          return acc
        },
        {} as Pick<ToolActionMap, A[number]>
      )

      return {
        scope,
        assistant,
        model,
        session,
        state,
        actions,
        quickPanel,
        quickPanelController: quickPanelContext,
        t
      } as ToolRenderContext<S, A>
    },
    [assistant, model, quickPanelContext, scope, session, t, toolsContext, getQuickPanelApiForTool]
  )

  // Build tool metadata (without rendering)
  // Tools with render: null are pure menu contributors and won't appear in UI
  const toolMetadata = useMemo(() => {
    return availableTools.map((tool) => ({
      key: tool.key as InputBarToolType,
      label: typeof tool.label === 'function' ? tool.label(t) : tool.label,
      tool
    }))
  }, [availableTools, t])

  // Declarative tools registration (for tools with quickPanel config)
  // This handles pure menu contributors and trigger handlers
  useEffect(() => {
    const disposeCallbacks: Array<() => void> = []

    for (const tool of availableTools) {
      if (!tool.quickPanel) continue

      const context = buildRenderContext(tool)

      // Register root menu items (declarative)
      if (tool.quickPanel.rootMenu) {
        const menuItems = tool.quickPanel.rootMenu.createMenuItems(context)
        const dispose = toolsContext.toolsRegistry.registerRootMenu(tool.key, menuItems)
        disposeCallbacks.push(dispose)
      }

      // Register triggers (declarative)
      if (tool.quickPanel.triggers) {
        for (const triggerConfig of tool.quickPanel.triggers) {
          const handler = triggerConfig.createHandler(context)
          const dispose = toolsContext.toolsRegistry.registerTrigger(tool.key, triggerConfig.symbol, handler)
          disposeCallbacks.push(dispose)
        }
      }
    }

    return () => {
      disposeCallbacks.forEach((dispose) => dispose())
    }
  }, [availableTools, buildRenderContext, toolsContext.toolsRegistry])

  // Filter visible tools (only those with render functions, not pure menu contributors)
  const visibleTools = useMemo(() => {
    // 1. Get explicitly visible tools from toolOrder
    const explicitlyVisible = toolOrder.visible
      .map((key) => {
        const meta = toolMetadata.find((item) => item.key === key)
        if (!meta || meta.tool.render === null) return null
        return {
          key: meta.key,
          label: meta.label,
          tool: meta.tool,
          visible: true
        }
      })
      .filter(Boolean) as ToolConfig[]

    // 2. Find new tools not in toolOrder (auto-show new tools)
    const knownToolKeys = new Set([...toolOrder.visible, ...toolOrder.hidden])
    const newTools = toolMetadata
      .filter((meta) => !knownToolKeys.has(meta.key) && meta.tool.render !== null)
      .map((meta) => ({
        key: meta.key,
        label: meta.label,
        tool: meta.tool,
        visible: true
      }))

    // 3. Merge: explicit order + new tools at end
    return [...explicitlyVisible, ...newTools]
  }, [toolMetadata, toolOrder.visible, toolOrder.hidden])

  const hiddenTools = useMemo(() => {
    return toolOrder.hidden
      .map((key) => {
        const meta = toolMetadata.find((item) => item.key === key)
        if (!meta || meta.tool.render === null) return null // Filter out pure menu contributors
        return {
          key: meta.key,
          label: meta.label,
          tool: meta.tool,
          visible: false
        }
      })
      .filter(Boolean) as ToolConfig[]
  }, [toolMetadata, toolOrder.hidden])

  const toggleToolVisibility = useCallback(
    (toolKey: InputBarToolType, isVisible: boolean | undefined) => {
      const newToolOrder: ToolOrderConfig = {
        visible: [...toolOrder.visible],
        hidden: [...toolOrder.hidden]
      }

      if (isVisible === true) {
        newToolOrder.visible = newToolOrder.visible.filter((key) => key !== toolKey)
        newToolOrder.hidden.push(toolKey)
      } else {
        newToolOrder.hidden = newToolOrder.hidden.filter((key) => key !== toolKey)
        newToolOrder.visible.push(toolKey)
      }

      dispatch(setToolOrder({ scope, toolOrder: newToolOrder }))
      setTargetTool(null)
    },
    [dispatch, scope, toolOrder]
  )

  const handleDragEnd = (result: DropResult) => {
    const { source, destination } = result
    if (!destination) return

    const sourceId = source.droppableId
    const destinationId = destination.droppableId

    const visibleKeys = visibleTools.map((t) => t.key)
    const hiddenKeys = hiddenTools.map((t) => t.key)

    const newToolOrder: ToolOrderConfig = {
      visible: [...visibleKeys],
      hidden: [...hiddenKeys]
    }

    const sourceArray = sourceId === 'inputbar-tools-visible' ? 'visible' : 'hidden'
    const destArray = destinationId === 'inputbar-tools-visible' ? 'visible' : 'hidden'

    if (sourceArray === destArray) {
      const items = newToolOrder[sourceArray]
      const [removed] = items.splice(source.index, 1)
      items.splice(destination.index, 0, removed)
    } else {
      const removed = newToolOrder[sourceArray][source.index]
      newToolOrder[sourceArray].splice(source.index, 1)
      newToolOrder[destArray].splice(destination.index, 0, removed)
    }

    dispatch(setToolOrder({ scope, toolOrder: newToolOrder }))
  }

  const getMenuItems = useMemo(() => {
    const baseItems: ItemType[] = [...visibleTools, ...hiddenTools].map((tool) => ({
      label: tool.label,
      key: tool.key,
      icon: (
        <div style={{ width: 20, height: 20, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {tool.visible ? <Check size={16} /> : undefined}
        </div>
      ),
      onClick: () => toggleToolVisibility(tool.key, tool.visible)
    }))

    if (targetTool) {
      baseItems.push({ type: 'divider' })
      baseItems.push({
        label: `${targetTool.visible ? t('chat.input.tools.collapse_in') : t('chat.input.tools.collapse_out')} "${targetTool.label}"`,
        key: 'selected_' + targetTool.key,
        icon: <div style={{ width: 20, height: 20 }}></div>,
        onClick: () => toggleToolVisibility(targetTool.key, targetTool.visible)
      })
    }

    return baseItems
  }, [hiddenTools, t, targetTool, toggleToolVisibility, visibleTools])

  const managerElements = useMemo(() => {
    return availableTools
      .map((tool) => {
        if (!tool.quickPanelManager) return null
        const Manager = tool.quickPanelManager
        const context = buildRenderContext(tool)
        return <Manager key={`${tool.key}-quick-panel-manager`} context={context} />
      })
      .filter((element): element is React.ReactElement => element !== null)
  }, [availableTools, buildRenderContext])

  const handleActivateMobileTool = useCallback((toolKey: InputBarToolType) => {
    const button = toolsContainerRef.current?.querySelector<HTMLElement>(
      `[data-key="${toolKey}"] button, [data-key="${toolKey}"] [role="button"]`
    )
    button?.click()
  }, [])

  return (
    <>
      <Dropdown menu={{ items: getMenuItems }} trigger={['contextMenu']}>
        <ToolsContainer
          ref={toolsContainerRef}
          className="inputbar-tools"
          onContextMenu={(e) => {
            const target = e.target as HTMLElement
            const isToolButton = target.closest('[data-key]')
            if (!isToolButton) {
              setTargetTool(null)
            }
          }}>
          {runtimeCapabilities.android || !dnd ? (
            <>
              <VisibleTools className={runtimeCapabilities.android ? 'mobile-visible-tools' : undefined}>
                {runtimeCapabilities.android && (
                  <MobileMoreToolsButton
                    type="button"
                    aria-label={t('mobile.composerTools.title')}
                    data-testid="mobile-composer-tools-trigger"
                    onClick={() => setMobileToolsOpen(true)}>
                    <Plus size={18} />
                  </MobileMoreToolsButton>
                )}
                {visibleTools.map((toolConfig) => {
                  const context = buildRenderContext(toolConfig.tool)
                  return (
                    <ToolWrapper
                      key={toolConfig.key}
                      data-key={toolConfig.key}
                      onContextMenu={runtimeCapabilities.android ? undefined : () => setTargetTool(toolConfig)}>
                      {toolConfig.tool.render?.(context)}
                    </ToolWrapper>
                  )
                })}
              </VisibleTools>
              {runtimeCapabilities.android && hiddenTools.length > 0 && (
                <HiddenAndroidTools aria-hidden="true">
                  {hiddenTools.map((toolConfig) => {
                    const context = buildRenderContext(toolConfig.tool)
                    return (
                      <div key={toolConfig.key} data-key={toolConfig.key}>
                        {toolConfig.tool.render?.(context)}
                      </div>
                    )
                  })}
                </HiddenAndroidTools>
              )}
            </>
          ) : (
            <dnd.DragDropContext onDragEnd={handleDragEnd}>
              <dnd.Droppable droppableId="inputbar-tools-visible" direction="horizontal">
                {(provided) => (
                  <VisibleTools ref={provided.innerRef} {...provided.droppableProps}>
                    {visibleTools.map((toolConfig, index) => {
                      const context = buildRenderContext(toolConfig.tool)
                      return (
                        <dnd.Draggable key={toolConfig.key} draggableId={toolConfig.key} index={index}>
                          {(provided, snapshot) => (
                            <DraggablePortal isDragging={snapshot.isDragging}>
                              <ToolWrapper
                                data-key={toolConfig.key}
                                onContextMenu={() => setTargetTool(toolConfig)}
                                ref={provided.innerRef}
                                {...provided.draggableProps}
                                {...provided.dragHandleProps}
                                style={provided.draggableProps.style}>
                                {toolConfig.tool.render?.(context)}
                              </ToolWrapper>
                            </DraggablePortal>
                          )}
                        </dnd.Draggable>
                      )
                    })}
                    {provided.placeholder}
                  </VisibleTools>
                )}
              </dnd.Droppable>
              <dnd.Droppable droppableId="inputbar-tools-hidden" direction="horizontal">
                {(provided) => (
                  <HiddenTools ref={provided.innerRef} {...provided.droppableProps}>
                    {hiddenTools.map((toolConfig, index) => {
                      const context = buildRenderContext(toolConfig.tool)
                      return (
                        <dnd.Draggable key={toolConfig.key} draggableId={toolConfig.key} index={index}>
                          {(provided, snapshot) => (
                            <DraggablePortal isDragging={snapshot.isDragging}>
                              <ToolWrapper
                                data-key={toolConfig.key}
                                onContextMenu={() => setTargetTool(toolConfig)}
                                ref={provided.innerRef}
                                {...provided.draggableProps}
                                {...provided.dragHandleProps}
                                style={{
                                  ...provided.draggableProps.style,
                                  transitionDelay: `${index * 0.02}s`
                                }}>
                                {toolConfig.tool.render?.(context)}
                              </ToolWrapper>
                            </DraggablePortal>
                          )}
                        </dnd.Draggable>
                      )
                    })}
                    {provided.placeholder}
                  </HiddenTools>
                )}
              </dnd.Droppable>
            </dnd.DragDropContext>
          )}
        </ToolsContainer>
      </Dropdown>
      {managerElements}
      {runtimeCapabilities.android && mobileToolsOpen && (
        <MobileComposerToolsSheet
          open={mobileToolsOpen}
          onClose={() => setMobileToolsOpen(false)}
          tools={[...visibleTools, ...hiddenTools].map((toolConfig) => ({
            key: toolConfig.key,
            label: toolConfig.label,
            visible: toolConfig.visible,
            renderControl: toolConfig.tool.render?.(buildRenderContext(toolConfig.tool, true))
          }))}
          onActivate={handleActivateMobileTool}
          onToggleVisibility={(toolKey, currentlyVisible) => toggleToolVisibility(toolKey, currentlyVisible)}
        />
      )}
    </>
  )
}

const MobileMoreToolsButton = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 40px;
  min-height: 40px;
  border-radius: 10px;
  border: 0.5px solid var(--color-border);
  background: var(--color-background-soft);
  color: var(--color-text-2);
  flex-shrink: 0;
  cursor: pointer;
`

InputbarTools.displayName = 'InputbarTools'

const ToolsContainer = styled.div`
  min-width: 0;
  display: flex;
  align-items: center;
  position: relative;
`

const VisibleTools = styled.div`
  height: 30px;
  display: flex;
  align-items: center;
  overflow-x: auto;
  &::-webkit-scrollbar {
    display: none;
  }
  -ms-overflow-style: none;
  scrollbar-width: none;
`

const HiddenTools = styled.div`
  height: 30px;
  display: flex;
  align-items: center;
  overflow-x: auto;
  &::-webkit-scrollbar {
    display: none;
  }
  -ms-overflow-style: none;
  scrollbar-width: none;
`

const HiddenAndroidTools = styled.div`
  display: none;
`

const ToolWrapper = styled.div`
  width: 30px;
  margin-right: 6px;
`

export default InputbarTools
