import { X } from "lucide-react"
import {
  DEVICE_PANEL_DEFAULT_WIDTH_PX,
  DEVICE_PANEL_MAX_WIDTH_PX,
  DEVICE_PANEL_MIN_WIDTH_PX,
  useDevicePanelStore,
} from "../stores/devicePanelStore"
import { useDragResize } from "../hooks/useDragResize"
import { DevicePage } from "./DevicePage"
import { cn } from "../lib/utils"

export function DevicePanel() {
  const open = useDevicePanelStore((s) => s.open)
  const close = useDevicePanelStore((s) => s.close)
  const widthPx = useDevicePanelStore((s) => s.widthPx)
  const setWidthPx = useDevicePanelStore((s) => s.setWidthPx)

  const resize = useDragResize({
    axis: "x",
    value: widthPx,
    min: DEVICE_PANEL_MIN_WIDTH_PX,
    max: DEVICE_PANEL_MAX_WIDTH_PX,
    invert: true,
    onCommit: setWidthPx,
    onReset: () => setWidthPx(DEVICE_PANEL_DEFAULT_WIDTH_PX),
  })

  return (
    <div
      className={cn(
        "fixed inset-y-0 right-0 z-[200] flex max-w-[95vw] flex-col bg-background border-l border-border shadow-xl",
        "transition-transform duration-300 ease-glide motion-reduce:transition-none",
        open ? "translate-x-0" : "translate-x-full"
      )}
      style={{ width: resize.size }}
      inert={!open}
    >
      <div
        {...resize.separatorProps}
        aria-label="Resize device panel"
        className={cn(
          "absolute inset-y-0 left-0 z-20 w-2 -translate-x-1/2 cursor-col-resize touch-none focus-visible:outline-none",
          "after:absolute after:inset-y-0 after:left-1/2 after:w-px after:-translate-x-1/2 after:transition-colors",
          resize.dragging ? "after:bg-primary" : "hover:after:bg-primary/60 focus-visible:after:bg-primary/60"
        )}
      />
      <button
        type="button"
        onClick={close}
        className="absolute top-3 right-3 z-10 flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
        title="Close device panel"
      >
        <X className="h-4 w-4" />
      </button>
      {open && <DevicePage />}
    </div>
  )
}
