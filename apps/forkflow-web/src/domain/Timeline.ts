/**
 * A live session as the page keeps it: every node the VM reported, by id, and the helpers that walk them. The VM holds
 * each paused continuation; the page holds what each one showed, so a jump back is a lookup.
 */
import { Schema } from "effect"

import { FlowNode, NodeId, SessionId, WorkflowId } from "./Flow.ts"

export const Session = Schema.Struct({
  sessionId: SessionId,
  workflowId: WorkflowId,
  /** Whether the root was woken from a sealed continuation rather than the workflow's start. */
  woken: Schema.Boolean,
  nodes: Schema.Array(FlowNode),
})
export type Session = typeof Session.Type

/** Which folio a decision is made in: the single Ledger Run, or one of the two What-If scenarios. */
export const Lane = Schema.Literals(["run", "a", "b"])
export type Lane = typeof Lane.Type

/** A What-If split: the node it forked at, and the node each scenario shows. */
export const Split = Schema.Struct({ forkId: NodeId, a: NodeId, b: NodeId })
export type Split = typeof Split.Type

export const rootId: NodeId = NodeId.make(0)

export const nodeOf = (session: Session, id: NodeId): FlowNode | undefined =>
  session.nodes.find((node) => node.id === id)

/** The nodes from the session's root to `id`, root first. */
export const pathTo = (session: Session, id: NodeId): ReadonlyArray<FlowNode> => {
  const path: Array<FlowNode> = []
  let cursor = nodeOf(session, id)
  while (cursor !== undefined) {
    path.unshift(cursor)
    cursor = cursor.parentId === null ? undefined : nodeOf(session, cursor.parentId)
  }
  return path
}

/** The node `choice` made from `parentId`, when the session already has it. */
export const childOf = (session: Session, parentId: NodeId, choice: string): FlowNode | undefined =>
  session.nodes.find((node) => node.parentId === parentId && node.choice === choice)

/** The session with `nodes` it didn't have yet, kept in id order. */
export const withNodes = (session: Session, nodes: ReadonlyArray<FlowNode>): Session => {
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
        nodes: [...session.nodes, ...fresh].sort((left, right) => left.id - right.id),
      }
}

/** `id` itself when it is paused, else its nearest paused ancestor. */
export const nearestPaused = (session: Session, id: NodeId): FlowNode | undefined => {
  const path = pathTo(session, id)
  for (let index = path.length - 1; index >= 0; index--) {
    if (path[index]!.view._tag === "Paused") return path[index]
  }
  return undefined
}

/** The deepest node both `a` and `b` descend from (or are). */
export const commonAncestor = (session: Session, a: NodeId, b: NodeId): NodeId => {
  const left = pathTo(session, a)
  const right = new Set(pathTo(session, b).map((node) => node.id))
  for (let index = left.length - 1; index >= 0; index--) {
    if (right.has(left[index]!.id)) return left[index]!.id
  }
  return rootId
}

/** How many branches leave `id`. */
export const branchCount = (session: Session, id: NodeId): number =>
  session.nodes.filter((node) => node.parentId === id).length
