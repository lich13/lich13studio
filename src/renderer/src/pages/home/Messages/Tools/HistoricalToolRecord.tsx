import type { ToolMessageBlock } from '@renderer/types/newMessage'
import { Collapse } from 'antd'

// Historical records never mount approval, progress or execution hooks.
export default function HistoricalToolRecord({ block }: { block: ToolMessageBlock }) {
  const record = block.metadata?.rawMcpToolResponse
  if (!record) return null

  const details: Record<string, unknown> = {
    status: record.status
  }
  if (record.arguments !== undefined) details.arguments = record.arguments
  if (record.partialArguments !== undefined) details.partialArguments = record.partialArguments
  if (block.error !== undefined) details.error = block.error
  if (record.response !== undefined) details.response = record.response

  return (
    <Collapse
      size="small"
      items={[
        {
          key: record.id,
          label: (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span>{record.tool?.name || record.id}</span>
              {record.status ? (
                <span style={{ fontSize: 12, color: 'var(--color-text-3)' }}>{record.status}</span>
              ) : null}
            </span>
          ),
          children: (
            <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>
              {JSON.stringify(details, null, 2)}
            </pre>
          )
        }
      ]}
    />
  )
}
