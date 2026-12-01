import type { ToolMessageBlock } from '@renderer/types/newMessage'

import HistoricalToolRecord from './HistoricalToolRecord'

interface Props {
  block: ToolMessageBlock
}

export default function MessageTools({ block }: Props) {
  if (!block.metadata?.rawMcpToolResponse) return null
  return <HistoricalToolRecord block={block} />
}
