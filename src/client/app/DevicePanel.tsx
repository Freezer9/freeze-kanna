import { X } from "lucide-react"
import { useDevicePanelStore } from "../stores/devicePanelStore"
import { DevicePage } from "./DevicePage"
import { cn } from "../lib/utils"

export function DevicePanel() {
  const open = useDevicePanelStore((s) => s.open)
  const close = useDevicePanelStore((s) => s.close)

  return (
    <div
      className={cn(
        "fixed inset-y-0 right-0 z-[200] flex w-[420px] max-w-[90vw] flex-col bg-background border-l border-border shadow-xl",
        "transition-transform duration-300 ease-glide motion-reduce:transition-none",
        open ? "translate-x-0" : "translate-x-full"
      )}
      inert={!open}
    >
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
