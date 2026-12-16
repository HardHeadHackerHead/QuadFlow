/** What an HTML card needs from the chat around it: the terminal whose composer "Tell the agent" fills. */
import { createContext, useContext } from 'react'

export const ShowContext = createContext<{ terminalId: string | null }>({ terminalId: null })
export const useShowContext = () => useContext(ShowContext)
