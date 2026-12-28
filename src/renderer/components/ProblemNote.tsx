import type { Problem } from '../use-task'

export function ProblemNote({ problem }: { problem: Problem | null }) {
  if (!problem) return null
  return (
    <div className="notice notice-stop" role="alert">
      <p>{problem.message}</p>
      <Details text={problem.details} />
    </div>
  )
}

export function Details({ text }: { text: string }) {
  if (!text) return null
  return <details><summary>Details</summary><pre>{text}</pre></details>
}
