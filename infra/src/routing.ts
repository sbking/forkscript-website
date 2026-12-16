export const domain = {
  name: "forkscript.com",
  aliases: ["forkscript.dev", "www.forkscript.com", "www.forkscript.dev"],
}

export const indexRequest = (request: Request) => new Request(new URL("index.html", request.url), request)
