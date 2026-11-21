import { useEffect } from 'react'
import { useApp } from '../store'
import { Editor } from './Editor'
import { Home } from './Home'
import { NewProjectSheet } from './NewProject'
import { BrandSheet, StyleSheet } from './Library'
import { ExportSheet, ImageSheet, ShortcutsSheet } from '../editor/Sheets'

export function App() {
  const { route, sheet, toast, set, loadLibrary, loadProjects } = useApp()

  useEffect(() => {
    void loadLibrary()
    void loadProjects()
  }, [loadLibrary, loadProjects])

  return (
    <>
      {route === 'home' ? <Home /> : <Editor />}
      {sheet === 'new' && <NewProjectSheet onClose={() => set({ sheet: null })} />}
      {sheet === 'export' && <ExportSheet onClose={() => set({ sheet: null })} />}
      {sheet === 'shortcuts' && <ShortcutsSheet onClose={() => set({ sheet: null })} />}
      {typeof sheet === 'object' && sheet?.kind === 'style' && <StyleSheet style={sheet.style} onClose={() => set({ sheet: null })} />}
      {typeof sheet === 'object' && sheet?.kind === 'brand' && <BrandSheet brand={sheet.brand} onClose={() => set({ sheet: null })} />}
      {typeof sheet === 'object' && sheet?.kind === 'image' && <ImageSheet onClose={() => set({ sheet: null })} />}
      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.action && <button onClick={() => { toast.action!.run(); set({ toast: null }) }}>{toast.action.label}</button>}
        </div>
      )}
    </>
  )
}
