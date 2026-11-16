import { useEffect, useState } from "react"
import { Navigate, useOutletContext, useParams } from "react-router-dom"
import { Loader2 } from "lucide-react"
import type { KannaState } from "./useKannaState"

/**
 * `/unii/:projectId`: opens the project's UniiChat, the one chat that never
 * ends, and lands in it. The chat is made the first time; after that this
 * only finds it.
 */
export function UniiPage() {
  const { socket } = useOutletContext<KannaState>()
  const { projectId = "" } = useParams()
  const [chatId, setChatId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setChatId(null)
    setError(null)
    socket.command<{ chatId: string }>({ type: "unii.open", projectId })
      .then((result) => { if (!cancelled) setChatId(result.chatId) })
      .catch((caught) => { if (!cancelled) setError(caught instanceof Error ? caught.message : String(caught)) })
    return () => { cancelled = true }
  }, [socket, projectId])

  if (chatId) return <Navigate to={`/chat/${chatId}`} replace />
  return (
    <div className="flex flex-1 items-center justify-center pt-14 md:pt-0">
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />}
    </div>
  )
}
