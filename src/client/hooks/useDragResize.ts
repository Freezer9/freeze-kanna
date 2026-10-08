import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"

interface UseDragResizeOptions {
  axis: "x" | "y"
  value: number
  min: number
  max: number
  /** Dragging toward the origin grows the pane: one anchored to the right or bottom edge. */
  invert?: boolean
  keyboardStepPx?: number
  onCommit: (value: number) => void
  onReset?: () => void
}

/**
 * A drag handle for one pane dimension. `size` follows the pointer live and
 * `onCommit` fires once, on release, so the store is written once per drag
 * rather than once per pointermove. Spread `separatorProps` on the handle.
 */
export function useDragResize({
  axis,
  value,
  min,
  max,
  invert = false,
  keyboardStepPx = 16,
  onCommit,
  onReset,
}: UseDragResizeOptions) {
  const clamp = (next: number) => Math.min(max, Math.max(min, next))
  const [dragValue, setDragValue] = useState<number | null>(null)
  const startRef = useRef<{ pointer: number; value: number } | null>(null)
  const latestRef = useRef(value)
  const size = clamp(dragValue ?? value)
  const dragging = dragValue !== null

  useEffect(() => {
    if (!dragging) return
    const { cursor, userSelect } = document.body.style
    document.body.style.cursor = axis === "x" ? "col-resize" : "row-resize"
    document.body.style.userSelect = "none"
    return () => {
      document.body.style.cursor = cursor
      document.body.style.userSelect = userSelect
    }
  }, [dragging, axis])

  const pointerOf = (event: PointerEvent<HTMLElement>) => (axis === "x" ? event.clientX : event.clientY)

  function handlePointerDown(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    startRef.current = { pointer: pointerOf(event), value: size }
    latestRef.current = size
    setDragValue(size)
  }

  function handlePointerMove(event: PointerEvent<HTMLElement>) {
    const start = startRef.current
    if (!start) return
    const delta = pointerOf(event) - start.pointer
    const next = clamp(start.value + (invert ? -delta : delta))
    latestRef.current = next
    setDragValue(next)
  }

  function handlePointerEnd() {
    if (!startRef.current) return
    startRef.current = null
    onCommit(Math.round(latestRef.current))
    setDragValue(null)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    const [shrinkKey, growKey] = axis === "x" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"]
    const direction = event.key === growKey ? 1 : event.key === shrinkKey ? -1 : 0
    if (direction === 0) return
    event.preventDefault()
    onCommit(Math.round(clamp(size + (invert ? -direction : direction) * keyboardStepPx)))
  }

  const separatorProps = {
    role: "separator" as const,
    "aria-orientation": axis === "x" ? ("vertical" as const) : ("horizontal" as const),
    "aria-valuenow": Math.round(size),
    "aria-valuemin": min,
    "aria-valuemax": max,
    tabIndex: 0,
    onPointerDown: handlePointerDown,
    onPointerMove: handlePointerMove,
    onPointerUp: handlePointerEnd,
    onPointerCancel: handlePointerEnd,
    onLostPointerCapture: handlePointerEnd,
    onDoubleClick: onReset,
    onKeyDown: handleKeyDown,
  }

  return { size, dragging, separatorProps }
}
