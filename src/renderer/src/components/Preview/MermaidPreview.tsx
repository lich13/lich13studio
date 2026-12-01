import { nanoid } from '@reduxjs/toolkit'
import { useMermaid } from '@renderer/hooks/useMermaid'
import React, { memo, useCallback, useEffect, useRef, useState } from 'react'

import { useDebouncedRender } from './hooks/useDebouncedRender'
import ImagePreviewLayout from './ImagePreviewLayout'
import { ShadowTransparentContainer } from './styles'
import type { BasicPreviewHandles, BasicPreviewProps } from './types'
import { renderSvgInShadowHost } from './utils'

/**
 * 预览 Mermaid 图表
 * - 使用 useDebouncedRender 改善体验
 * - 使用 shadow dom 渲染 SVG
 */
const MermaidPreview = ({
  children,
  enableToolbar = false,
  ref
}: BasicPreviewProps & { ref?: React.RefObject<BasicPreviewHandles | null> }) => {
  const diagramId = useRef<string>(`mermaid-${nanoid(6)}`).current
  const [isVisible, setIsVisible] = useState(false)
  const { mermaid, isLoading: isLoadingMermaid, error: mermaidError, forceRenderKey } = useMermaid(isVisible)

  /**
   * 定义渲染函数，在临时容器中测量，在 shadow dom 中渲染。
   * 如果这个方案有问题，可以回退到 innerHTML。
   */
  const renderMermaid = useCallback(
    async (content: string, container: HTMLDivElement) => {
      // 验证语法，提前抛出异常
      await mermaid.parse(content)

      // 获取容器宽度
      const { width } = container.getBoundingClientRect()
      if (width === 0) return

      // 创建临时的 div 用于 mermaid 测量
      const measureEl = document.createElement('div')
      measureEl.style.position = 'absolute'
      measureEl.style.left = '-9999px'
      measureEl.style.top = '-9999px'
      measureEl.style.width = `${width}px`
      document.body.appendChild(measureEl)

      try {
        const { svg } = await mermaid.render(diagramId, content, measureEl)

        // 避免不可见时产生 undefined 和 NaN
        const fixedSvg = svg.replace(/translate\(undefined,\s*NaN\)/g, 'translate(0, 0)')

        // 有问题可以回退到 innerHTML
        renderSvgInShadowHost(fixedSvg, container)
        // container.innerHTML = fixedSvg
      } finally {
        document.body.removeChild(measureEl)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [diagramId, mermaid, forceRenderKey]
  )

  // 可见性检测函数
  const shouldRender = useCallback(() => {
    return !isLoadingMermaid && isVisible
  }, [isLoadingMermaid, isVisible])

  // 使用预览渲染器 hook
  const {
    containerRef,
    error: renderError,
    isLoading: isRendering
  } = useDebouncedRender(children, renderMermaid, {
    debounceDelay: 300,
    shouldRender
  })

  /**
   * 监听可见性与尺寸变化（处理 fold 隐藏及视口外懒渲染），替代祖先链 MutationObserver 强制回流。
   */
  useEffect(() => {
    const element = containerRef.current
    if (!element) return

    let intersecting = typeof IntersectionObserver === 'undefined'
    let hasSize = element.getBoundingClientRect().width > 0
    const syncVisibility = () => {
      setIsVisible(intersecting && hasSize)
    }
    syncVisibility()

    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              intersecting = entries.some((entry) => entry.isIntersecting)
              syncVisibility()
            },
            { rootMargin: '120px 0px' }
          )
        : null
    io?.observe(element)

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver((entries) => {
            const rect = entries[0]?.contentRect
            hasSize = Boolean(rect && rect.width > 0)
            syncVisibility()
          })
        : null
    ro?.observe(element)

    return () => {
      io?.disconnect()
      ro?.disconnect()
    }
  }, [containerRef])

  // 合并加载状态和错误状态
  const isLoading = isLoadingMermaid || isRendering
  const error = mermaidError || renderError

  return (
    <ImagePreviewLayout
      loading={isLoading}
      error={error}
      enableToolbar={enableToolbar}
      ref={ref}
      imageRef={containerRef}
      source="mermaid">
      <ShadowTransparentContainer ref={containerRef} className="mermaid special-preview" />
    </ImagePreviewLayout>
  )
}

export default memo(MermaidPreview)
