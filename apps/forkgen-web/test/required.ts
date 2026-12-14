import { Option } from "effect"

export const required = <T>(value: T | null | undefined): NonNullable<T> =>
  Option.getOrThrow(Option.fromNullishOr(value))
