import { create } from "zustand"
import { persist } from "zustand/middleware"

export const DEVICE_PANEL_MIN_WIDTH_PX = 320
export const DEVICE_PANEL_MAX_WIDTH_PX = 1200
export const DEVICE_PANEL_DEFAULT_WIDTH_PX = 420

export const DEVICE_MIRROR_MIN_HEIGHT_PX = 160
export const DEVICE_MIRROR_MAX_HEIGHT_PX = 900
export const DEVICE_MIRROR_DEFAULT_HEIGHT_PX = 320

/** "mobile" frames the mirror as a portrait phone; "desktop" fills the pane. */
export type DeviceMirrorMode = "mobile" | "desktop"

interface DevicePanelStore {
  open: boolean
  widthPx: number
  mirrorHeightPx: number
  mirrorMode: DeviceMirrorMode
  toggle: () => void
  close: () => void
  setWidthPx: (widthPx: number) => void
  setMirrorHeightPx: (heightPx: number) => void
  setMirrorMode: (mode: DeviceMirrorMode) => void
}

export const useDevicePanelStore = create<DevicePanelStore>()(
  persist(
    (set) => ({
      open: false,
      widthPx: DEVICE_PANEL_DEFAULT_WIDTH_PX,
      mirrorHeightPx: DEVICE_MIRROR_DEFAULT_HEIGHT_PX,
      mirrorMode: "mobile",
      toggle: () => set((s) => ({ open: !s.open })),
      close: () => set({ open: false }),
      setWidthPx: (widthPx) => set({ widthPx }),
      setMirrorHeightPx: (mirrorHeightPx) => set({ mirrorHeightPx }),
      setMirrorMode: (mirrorMode) => set({ mirrorMode }),
    }),
    {
      name: "device-panel",
      version: 1,
      partialize: ({ widthPx, mirrorHeightPx, mirrorMode }) => ({ widthPx, mirrorHeightPx, mirrorMode }),
    }
  )
)
