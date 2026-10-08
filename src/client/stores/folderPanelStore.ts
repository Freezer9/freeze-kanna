import { create } from "zustand"

interface FolderPanelStore {
  open: boolean
  rootPath: string | null
  openAt: (path: string) => void
  close: () => void
}

export const useFolderPanelStore = create<FolderPanelStore>((set) => ({
  open: false,
  rootPath: null,
  openAt: (path) => set({ open: true, rootPath: path }),
  close: () => set({ open: false }),
}))
