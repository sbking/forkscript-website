export const domain = {
  name: "forkscript.com",
  aliases: ["forkscript.dev", "www.forkscript.com", "www.forkscript.dev"],
}

export const indexRequest = (request: Request) => new Request(new URL("index.html", request.url), request)

const ipv6NetworkGroups = 4

export const visitorKey = (request: Request) => {
  const address = request.headers.get("cf-connecting-ip") ?? "unknown"

  if (!address.includes(":")) {
    return address
  }

  const [head = "", tail] = address.split("::")
  const left = head === "" ? [] : head.split(":")
  const right = tail === undefined || tail === "" ? [] : tail.split(":")
  const zeros = tail === undefined ? 0 : 8 - left.length - right.length

  return [...left, ...Array.from({ length: Math.max(zeros, 0) }, () => "0"), ...right]
    .slice(0, ipv6NetworkGroups)
    .join(":")
}
