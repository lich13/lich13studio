import throttle from 'lodash/throttle'
import type { FC } from 'react'
import { useCallback, useEffect, useRef } from 'react'
import styled from 'styled-components'

export interface ScrollbarProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'onScroll'> {
  ref?: React.Ref<HTMLDivElement | null>
  onScroll?: () => void // Custom onScroll prop for useScrollPosition's handleScroll
}

const Scrollbar: FC<ScrollbarProps> = ({ ref: passedRef, children, onScroll: externalOnScroll, ...htmlProps }) => {
  const internalRef = useRef<HTMLDivElement | null>(null)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const setMergedRef = useCallback(
    (el: HTMLDivElement | null) => {
      internalRef.current = el
      if (typeof passedRef === 'function') {
        passedRef(el)
      } else if (passedRef && typeof passedRef === 'object') {
        ;(passedRef as React.MutableRefObject<HTMLDivElement | null>).current = el
      }
    },
    [passedRef]
  )

  const clearScrollingTimeout = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
  }, [])

  const handleScroll = useCallback(() => {
    internalRef.current?.classList.add('is-scrolling')
    clearScrollingTimeout()
    timeoutRef.current = setTimeout(() => {
      internalRef.current?.classList.remove('is-scrolling')
      timeoutRef.current = null
    }, 1500)
  }, [clearScrollingTimeout])

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const throttledInternalScrollHandler = useCallback(throttle(handleScroll, 100, { leading: true, trailing: true }), [
    handleScroll
  ])

  const combinedOnScroll = useCallback(() => {
    throttledInternalScrollHandler()
    externalOnScroll?.()
  }, [throttledInternalScrollHandler, externalOnScroll])

  useEffect(() => {
    return () => {
      clearScrollingTimeout()
      throttledInternalScrollHandler.cancel()
    }
  }, [throttledInternalScrollHandler, clearScrollingTimeout])

  return (
    <ScrollBarContainer {...htmlProps} onScroll={combinedOnScroll} ref={setMergedRef}>
      {children}
    </ScrollBarContainer>
  )
}

const ScrollBarContainer = styled.div`
  overflow-y: auto;
  scrollbar-gutter: stable;
  &::-webkit-scrollbar-thumb {
    transition: background 2s ease;
    background: transparent;
    &:hover {
      background: var(--color-scrollbar-thumb-hover);
    }
  }
  &.is-scrolling::-webkit-scrollbar-thumb {
    background: var(--color-scrollbar-thumb);
  }
`

Scrollbar.displayName = 'Scrollbar'

export default Scrollbar
