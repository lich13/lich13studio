import { ErrorBoundary } from '@renderer/components/ErrorBoundary'
import type { ToolMessageBlock } from '@renderer/types/newMessage'
import { Collapse, type CollapseProps } from 'antd'
import { Wrench } from 'lucide-react'
import React, { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import MessageTools from '../Tools/MessageTools'
import BlockErrorFallback from './BlockErrorFallback'

const Container = styled.div`
  width: fit-content;
  max-width: 100%;

  /* Only style the direct group collapse, not nested tool collapses */
  > .ant-collapse {
    background: transparent;
    border: none;

    > .ant-collapse-item {
      border: none !important;

      > .ant-collapse-header {
        padding: 8px 12px !important;
        background: var(--color-background);
        border: 1px solid var(--color-border);
        border-radius: 0.75rem !important;
        display: flex;
        align-items: center;

        .ant-collapse-expand-icon {
          padding: 0 !important;
          margin-left: 8px;
          height: auto !important;
        }
      }

      > .ant-collapse-content {
        border: none;
        background: transparent;

        > .ant-collapse-content-box {
          padding: 4px 0 0 0 !important;
          display: flex;
          flex-direction: column;
          gap: 4px;
        }
      }
    }
  }
`

const GroupHeader = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 500;

  .tool-icon {
    color: var(--color-primary);
  }

  .tool-count {
    color: var(--color-text-1);
  }
`

const ScrollableToolList = styled.div`
  max-height: 300px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
`

const ToolItem = styled.div`
  opacity: 0.85;
`

interface Props {
  blocks: ToolMessageBlock[]
}

const GroupHeaderContent = React.memo(({ count }: { count: number }) => {
  const { t } = useTranslation()
  return (
    <GroupHeader>
      <Wrench size={14} className="tool-icon" />
      <span className="tool-count">{t('message.tools.groupHeader', { count })}</span>
    </GroupHeader>
  )
})
GroupHeaderContent.displayName = 'GroupHeaderContent'

const ToolListContent = React.memo(({ blocks }: { blocks: ToolMessageBlock[] }) => (
  <ScrollableToolList>
    {blocks.map((block) => (
      <ToolItem key={block.id} data-block-id={block.id}>
        <ErrorBoundary fallbackComponent={BlockErrorFallback}>
          <MessageTools block={block} />
        </ErrorBoundary>
      </ToolItem>
    ))}
  </ScrollableToolList>
))
ToolListContent.displayName = 'ToolListContent'

const ToolBlockGroup: React.FC<Props> = ({ blocks }) => {
  const [activeKey, setActiveKey] = useState<string[]>([])

  const handleChange = (keys: string | string[]) => {
    setActiveKey(Array.isArray(keys) ? keys : [keys])
  }

  const items: CollapseProps['items'] = useMemo(
    () => [
      {
        key: 'tool-group',
        label: <GroupHeaderContent count={blocks.length} />,
        children: <ToolListContent blocks={blocks} />
      }
    ],
    [blocks]
  )

  return (
    <Container>
      <Collapse
        ghost
        size="small"
        expandIconPosition="end"
        activeKey={activeKey}
        onChange={handleChange}
        items={items}
      />
    </Container>
  )
}

export default React.memo(ToolBlockGroup)
