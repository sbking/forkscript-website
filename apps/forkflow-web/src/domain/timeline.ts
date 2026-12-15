import { Schema, Predicate } from "effect"

import { FlowNodeSchema, NodeIdSchema, SessionIdSchema, WorkflowIdSchema } from "./flow.ts"
import type { FlowNode, NodeId } from "./flow.ts"

export const SessionSchema = Schema.Struct({
  sessionId: SessionIdSchema,
  workflowId: WorkflowIdSchema,

  woken: Schema.Boolean,
  nodes: Schema.Array(FlowNodeSchema),
})

export type Session = typeof SessionSchema.Type

export const LaneSchema = Schema.Literals(["run", "a", "b"])

export type Lane = typeof LaneSchema.Type

export const SplitSchema = Schema.Struct({ forkId: NodeIdSchema, a: NodeIdSchema, b: NodeIdSchema })

export type Split = typeof SplitSchema.Type

export const rootId: NodeId = NodeIdSchema.make(0)

export const nodeOf = (session: Session, id: NodeId): FlowNode | undefined =>
  session.nodes.find((node) => node.id === id)

export const pathTo = (session: Session, id: NodeId): readonly FlowNode[] => {
  const path: FlowNode[] = []
  let cursor = nodeOf(session, id)

  while (cursor !== undefined) {
    path.unshift(cursor)
    cursor = cursor.parentId === null ? undefined : nodeOf(session, cursor.parentId)
  }

  return path
}

export const childOf = (session: Session, parentId: NodeId, choice: string): FlowNode | undefined =>
  session.nodes.find((node) => node.parentId === parentId && node.choice === choice)

export const withNodes = (session: Session, nodes: readonly FlowNode[]): Session => {
  const fresh = nodes.filter(
    (node, index) =>
      nodeOf(session, node.id) === undefined && nodes.findIndex((other) => other.id === node.id) === index
  )

  return fresh.length === 0
    ? session
    : {
        sessionId: session.sessionId,
        workflowId: session.workflowId,
        woken: session.woken,
        nodes: [...session.nodes, ...fresh].toSorted((left, right) => left.id - right.id),
      }
}

export const nearestPaused = (session: Session, id: NodeId): FlowNode | undefined =>
  pathTo(session, id).findLast((node) => Predicate.isTagged(node.view, "Paused"))

export const commonAncestor = (session: Session, a: NodeId, b: NodeId): NodeId => {
  const right = new Set(pathTo(session, b).map((node) => node.id))

  return pathTo(session, a).findLast((node) => right.has(node.id))?.id ?? rootId
}
