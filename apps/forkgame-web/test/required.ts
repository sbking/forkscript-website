import { Option } from "effect"

export const required = <A>(value: A | null | undefined) => Option.getOrThrow(Option.fromNullishOr(value))
