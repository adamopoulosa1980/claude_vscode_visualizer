// Chooses between the canvas map (2D / pseudo-3D) and the WebGL map.
import { createSignal, lazy, Show, Suspense } from "solid-js"
import type { DagNode } from "../../src/types"
import { NeuralMap, type RunStatus } from "./NeuralMap"
import { t } from "../i18n"

// three.js is only downloaded when the WebGL view is opened
const NeuralMap3D = lazy(() => import("./NeuralMap3D").then((m) => ({ default: m.NeuralMap3D })))

const GL_KEY = "agent-visualizer:mapgl"
const MODE_KEY = "agent-visualizer:map3d" // read by the canvas map on mount

interface Props {
  nodes: Record<string, DagNode>
  status: RunStatus
  selectedId: string | null
  onSelect: (node: DagNode | null) => void
  /** Grouped view controls (see gui/grouping.ts) */
  grouped?: boolean
  onToggleGrouping?: () => void
  onCollapseAll?: () => void
}

const store = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v)
  } catch {}
}

export function MapView(props: Props) {
  let initial = false
  try {
    initial = localStorage.getItem(GL_KEY) === "1"
  } catch {}
  const [gl, setGl] = createSignal(initial)

  return (
    <Show
      when={gl()}
      fallback={
        <NeuralMap
          nodes={props.nodes}
          status={props.status}
          selectedId={props.selectedId}
          onSelect={props.onSelect}
          grouped={props.grouped}
          onToggleGrouping={props.onToggleGrouping}
          onCollapseAll={props.onCollapseAll}
          onFull3d={() => {
            store(GL_KEY, "1")
            setGl(true)
          }}
        />
      }
    >
      <Suspense
        fallback={
          <div class="nm-wrap">
            <div class="nm-empty">
              <div class="nm-empty-title">{t("map.loadingWebgl")}</div>
            </div>
          </div>
        }
      >
        <NeuralMap3D
          nodes={props.nodes}
          status={props.status}
          selectedId={props.selectedId}
          onSelect={props.onSelect}
          grouped={props.grouped}
          onToggleGrouping={props.onToggleGrouping}
          onCollapseAll={props.onCollapseAll}
          onMode={(mode) => {
            store(MODE_KEY, mode)
            store(GL_KEY, "0")
            setGl(false)
          }}
        />
      </Suspense>
    </Show>
  )
}
