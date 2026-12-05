/**
 * English phrase-structure parser, lexicon reader, and plain-English gloss generator for the Telescope and Time Flies
 * specimens.
 */
import type { FxGlobal, SharedCell } from "@forkscript-website/forkscript-runtime"
import type { Attachment, ParseReport, Reading, Token, TreeNode } from "../domain/Parse.ts"
import type { ParseCoreExports } from "./parse.core.guest.ts"

declare const Fx: FxGlobal
declare const Parse: ParseCoreExports["Parse"]
declare const DepthLimit: ParseCoreExports["DepthLimit"]
declare const TreeLevels: ParseCoreExports["TreeLevels"]
declare const ReadingLimit: ParseCoreExports["ReadingLimit"]
declare const diagnose: ParseCoreExports["diagnose"]
declare const explore: ParseCoreExports["explore"]
declare const leafNode: ParseCoreExports["leafNode"]
declare const phrase: ParseCoreExports["phrase"]
declare const bracketOf: ParseCoreExports["bracketOf"]
declare const levelsOf: ParseCoreExports["levelsOf"]
declare const wordsOf: ParseCoreExports["wordsOf"]

/** The parts of speech the English parser reads, by their short names. */
const PartsOfSpeech = ["Pron", "Det", "Noun", "Verb", "Prep", "Adj", "Gerund", "Aux"]

/** Maps short part-of-speech names and Penn Treebank tags to canonical categories. */
const TagCategories: Record<string, string> = {
  PRP: "Pron",
  DT: "Det",
  "PRP$": "Det",
  NN: "Noun",
  NNS: "Noun",
  NNP: "Noun",
  VB: "Verb",
  VBD: "Verb",
  VBZ: "Verb",
  VBP: "Verb",
  VBG: "Gerund",
  JJ: "Adj",
  IN: "Prep",
  MD: "Aux",
}
for (const part of PartsOfSpeech) TagCategories[part] = part

const IrregularVerbBases: Record<string, string> = {
  saw: "see",
  watched: "watch",
  heard: "hear",
  spotted: "spot",
  flies: "fly",
  likes: "like",
  like: "like",
  time: "time",
  shot: "shoot",
  hit: "hit",
  met: "meet",
  found: "find",
}

const PrepositionWords = ["with", "in", "on", "like", "near", "under", "by", "at"]

const CopulaWords = ["be", "is", "are", "was", "were", "seem", "seems", "feel", "feels", "look", "looks"]

const MaxEnglishWords = 24

interface EnglishParse {
  readonly tree: TreeNode
  readonly tags: ReadonlyArray<string>
}

/** Parses `word: TAG | TAG` lines (`#` starts a comment) into a lowercase lexicon map. */
function readLexicon(text: string): Record<string, Array<string>> {
  const lexicon: Record<string, Array<string>> = {}
  const lines = text.split("\n")
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const rawLine = lines[lineIndex] ?? ""
    const line = rawLine.replace(/#.*$/, "").trim()
    if (line === "") continue
    const colon = line.indexOf(":")
    if (colon <= 0) diagnose('Needs "word: TAG | TAG"', lineIndex + 1)
    const word = line.slice(0, colon).trim().toLowerCase()
    const tags = line
      .slice(colon + 1)
      .split("|")
      .map((tag) => tag.trim())
    for (const tag of tags) {
      if (TagCategories[tag] === undefined) {
        const known = PartsOfSpeech.join(", ")
        diagnose(`Unknown tag "${tag}" for "${word}" (use ${known})`, lineIndex + 1)
      }
    }
    if (!/^[a-z']+$/.test(word)) diagnose(`"${word}" isn't a word`, lineIndex + 1)
    lexicon[word] = tags
  }
  return lexicon
}

/** Tokenizes a sentence into lower-case words, preserving the pronoun `I`. */
function wordsIn(sentence: string): Array<string> {
  return sentence
    .toLowerCase()
    .split(/[^a-z']+/)
    .filter((word) => word !== "")
    .map((word) => (word === "i" ? "I" : word))
}

/**
 * S → NP VP | VP; NP → Pron | Gerund NP | Det? Adj* Noun+ RelClause? PP*;
 * RelClause → NP Verb; VP → Aux VP | Verb NP? Adj? PP*; PP → Prep NP.
 * Every ambiguous word forks on its tag, every PP or relative clause on attachment.
 */
function englishParser(
  words: ReadonlyArray<string>,
  lexicon: Record<string, Array<string>>,
  depthCut: SharedCell<boolean>
): () => EnglishParse {
  const tagsOf = (word: string): ReadonlyArray<string> =>
    lexicon[word.toLowerCase()] ?? ["Noun"]

  return () => {
    /** The next word to read. Each branch has its own copy. */
    let pos = 0
    /** Phrases open on this branch's stack. */
    let depth = 0
    const tags: Array<string> = []

    // ---- Core grammar rules (every ambiguity calls Parse.choose) ----
    /** An ambiguous word forks once per part of speech. */
    function tagWord(index: number): string {
      const word = words[index] ?? ""
      const options = tagsOf(word)
      if (options.length === 1) return options[0] ?? "Noun"
      const label = `POS ${word}`
      return options[
        Parse.choose(options.length, label, index)
      ] ?? "Noun"
    }

    function parseNounPhrase(): TreeNode {
      if (!startsNounGroup()) return readBaseNounPhrase()
      let np = attachRelClause(takeNounGroup())
      // 1 attaches here; 0 passes PP outward
      while (nextIs("Prep") &&
        Parse.choose(2, "attach PP to NP", pos) === 1) {
        const pp = parsePrepPhrase()
        np = phrase("NP", [np, pp], "attach PP to NP")
      }
      return np
    }

    function attachRelClause(group: Array<TreeNode>): TreeNode {
      const base = phrase("NP", group, null)
      // 0 attaches RelClause; 1 stops here
      if (startsRelSubject() &&
        Parse.choose(2, "attach RelClause", pos) === 0) {
        const rel = parseRelClause()
        return phrase(
          "NP",
          [base, rel],
          "attach RelClause"
        )
      }
      return base
    }

    function parseVerbPhrase(): TreeNode {
      if (nextIs("Aux")) return readModalPhrase()
      const parts = readVerbAndObject()
      let fork: string | null = null
      // 0 attaches PP to VP; 1 stops here
      while (nextIs("Prep") &&
        Parse.choose(2, "attach PP to VP", pos) === 0) {
        parts.push(parsePrepPhrase())
        fork = "attach PP to VP"
      }
      return phrase("VP", parts, fork)
    }

    // ---- Entry: parse S → NP VP | VP (tagging words on demand) ------
    const tree = nextIs("Verb")
      ? phrase("S", [withinDepth(parseVerbPhrase)], null)
      : phrase(
          "S",
          [withinDepth(parseNounPhrase), withinDepth(parseVerbPhrase)],
          null
        )
    if (pos < words.length) {
      Parse.fail("words left over", pos, words.slice(pos).join(" "))
    }
    // NPs that took PPs nest without a call: measure the tree.
    if (levelsOf(tree) > TreeLevels) {
      depthCut.value = true
      Parse.fail("depth limit", pos, "tree")
    }
    return { tree, tags }

    // ---- Phrase helpers ---------------------------------------------
    function tagAt(index: number): string | undefined {
      if (index >= words.length) return undefined
      if (tags[index] === undefined) tags[index] = tagWord(index)
      return tags[index]
    }

    function nextCategory(): string {
      const tag = tagAt(pos)
      return tag === undefined ? "" : (TagCategories[tag] ?? "")
    }

    function nextIs(partOfSpeech: string): boolean {
      return nextCategory() === partOfSpeech
    }

    function takeWord(): TreeNode {
      const word = words[pos] ?? ""
      const tag = tagAt(pos) ?? "Noun"
      const fork = tagsOf(word).length > 1 ? `POS ${word}` : null
      const node = leafNode(tag, word, pos, fork)
      pos++
      return node
    }

    function startsNounPhrase(): boolean {
      const cat = nextCategory()
      return (
        cat === "Pron" ||
        cat === "Det" ||
        cat === "Adj" ||
        cat === "Noun" ||
        cat === "Gerund"
      )
    }

    function startsNounGroup(): boolean {
      const cat = nextCategory()
      return cat === "Det" || cat === "Adj" || cat === "Noun"
    }

    function startsRelSubject(): boolean {
      const cat = nextCategory()
      return cat === "Pron" || cat === "Det" || cat === "Adj" || cat === "Noun"
    }

    function differentFromPrev(group: ReadonlyArray<TreeNode>): boolean {
      const prev = group[group.length - 1]
      return prev === undefined || prev.word !== words[pos]
    }

    function currentWord(): string {
      return words[pos] ?? "end"
    }

    /** Runs one phrase's parser up to `DepthLimit` nested phrases. */
    function withinDepth(parse: () => TreeNode): TreeNode {
      if (depth >= DepthLimit) {
        depthCut.value = true
        Parse.fail("depth limit", pos, currentWord())
      }
      depth++
      const node = parse()
      depth--
      return node
    }

    /** PP → Prep NP: one phrase deeper, and its object one more. */
    function parsePrepPhrase(): TreeNode {
      return withinDepth(() => {
        const preposition = takeWord()
        const object = withinDepth(parseNounPhrase)
        return phrase("PP", [preposition, object], null)
      })
    }

    /** RelClause → (Pron | NounGroup) Verb: reduced object relative. */
    function parseRelClause(): TreeNode {
      return withinDepth(() => {
        const subject = withinDepth(parseRelSubject)
        if (!nextIs("Verb")) {
          Parse.fail("expected a verb", pos, currentWord())
        }
        return phrase("RelClause", [subject, takeWord()], null)
      })
    }

    function parseRelSubject(): TreeNode {
      if (nextIs("Pron")) return phrase("NP", [takeWord()], null)
      return phrase("NP", takeNounGroup(), null)
    }

    /** Determiners, adjectives, and nouns: "the old man". */
    function takeNounGroup(): Array<TreeNode> {
      const group: Array<TreeNode> = []
      if (nextIs("Det")) group.push(takeWord())
      while (differentFromPrev(group) && nextIs("Adj")) {
        group.push(takeWord())
      }
      if (!nextIs("Noun")) {
        Parse.fail("expected a noun", pos, currentWord())
      }
      group.push(takeWord())
      while (
        differentFromPrev(group) &&
        nextIs("Noun") &&
        Parse.choose(2, "compound noun", pos) === 0
      ) {
        group.push(takeWord())
      }
      return group
    }

    /** A pronoun ("I") or a gerund phrase ("flying planes"). */
    function readBaseNounPhrase(): TreeNode {
      if (nextIs("Pron")) {
        return phrase("NP", [takeWord()], null)
      }
      if (!nextIs("Gerund")) {
        Parse.fail("expected a noun", pos, currentWord())
      }
      const gerund = takeWord()
      const object = withinDepth(parseNounPhrase)
      return phrase("NP", [gerund, object], null)
    }

    /** A modal and the verb phrase it governs: "can be". */
    function readModalPhrase(): TreeNode {
      const aux = takeWord()
      const rest = withinDepth(parseVerbPhrase)
      return phrase("VP", [aux, rest], null)
    }

    /** The verb, followed by a fork on whether an object follows. */
    function readVerbAndObject(): Array<TreeNode> {
      if (!nextIs("Verb")) {
        Parse.fail("expected a verb", pos, currentWord())
      }
      const verb = takeWord()
      const parts = [verb]
      if (startsNounPhrase() && Parse.choose(2, "object NP", pos) === 0) {
        parts.push(withinDepth(parseNounPhrase))
      } else if (nextIs("Adj") && CopulaWords.includes(verb.word ?? "")) {
        parts.push(phrase("ADJP", [takeWord()], null))
      }
      return parts
    }
  }
}

// ---- English gloss & attachment helpers -------------------------------------------------------------------------

function baseVerbOf(verb: string): string {
  return IrregularVerbBases[verb] ?? verb.replace(/(ed|es|s)$/, "")
}

function textOf(node: TreeNode): string {
  return wordsOf(node).join(" ")
}

/** The NP or VP each prepositional phrase modifies, sorted by start position. */
function attachmentsOf(tree: TreeNode): Array<Attachment> {
  const attachments: Array<Attachment> = []
  function visit(node: TreeNode): void {
    for (const child of node.children) {
      if (child.label === "PP") {
        const target = node.label === "VP" ? node : node.children[0]
        const site = node.label === "NP" && target !== undefined ? target : node
        attachments.push({
          phrase: textOf(child),
          start: child.start,
          host: node.label,
          hostStart: site.start,
          hostEnd: site.end,
          hostText: textOf(site),
        })
      }
      visit(child)
    }
  }
  visit(tree)
  return attachments.sort((left, right) => left.start - right.start)
}

function firstLeaf(node: TreeNode, matchesTag: (tag: string) => boolean): TreeNode | null {
  if (node.word !== null) return matchesTag(node.label) ? node : null
  for (const child of node.children) {
    const found = firstLeaf(child, matchesTag)
    if (found !== null) return found
  }
  return null
}

/** An NP without trailing PPs: `the man` of `the man with a hat`. */
function coreOf(node: TreeNode): string {
  const firstChild = node.children[0]
  const secondChild = node.children[1]
  if (node.label === "NP" && firstChild?.label === "NP" && secondChild?.label === "PP") {
    return coreOf(firstChild)
  }
  return textOf(node)
}

/** A host's own words before its first preposition. */
function coreText(text: string): string {
  const words = text.split(" ")
  const cutIndex = words.findIndex((word, index) => index > 0 && PrepositionWords.includes(word))
  return (cutIndex < 0 ? words : words.slice(0, cutIndex)).join(" ")
}

function ppGloss(
  attachment: Attachment,
  actor: string,
  verb: string,
  object: TreeNode | undefined
): string {
  const preposition = attachment.phrase.split(" ")[0] ?? ""
  const target = coreText(attachment.phrase.slice(preposition.length + 1))
  const hostCore = attachment.host === "VP" ? "" : coreText(attachment.hostText)
  const objectSuffix = object === undefined ? "" : ` ${coreOf(object)}`
  if (attachment.host === "VP") {
    if (preposition === "with") {
      return `${actor} used ${target} to ${baseVerbOf(verb)}${objectSuffix}`
    }
    if (preposition === "like") {
      return `${actor} ${verb}${objectSuffix} the way ${target} would`
    }
    return `the ${baseVerbOf(verb)}ing happened ${preposition} ${target}`
  }
  if (preposition === "with") return `${hostCore} had ${target}`
  if (preposition === "like") return `${hostCore} resemble ${target}`
  return `${hostCore} was ${preposition} ${target}`
}

function hasRelClause(node: TreeNode): boolean {
  if (node.label === "RelClause") return true
  for (const child of node.children) {
    if (hasRelClause(child)) return true
  }
  return false
}

function isBuffaloSentence(words: ReadonlyArray<string>): boolean {
  return words.length > 0 && words.every((word) => word === "buffalo")
}

function renderClauseLeaf(leaf: TreeNode): string {
  const cat = TagCategories[leaf.label] ?? leaf.label
  if (leaf.word === "buffalo") {
    if (cat === "Noun") return "bison"
    if (cat === "Verb") return "bully"
    if (cat === "Adj") return "Buffalo"
  }
  return leaf.word ?? ""
}

function renderClauseNp(node: TreeNode): string {
  const first = node.children[0]
  const second = node.children[1]
  if (node.label === "NP" && first !== undefined && second !== undefined) {
    if (second.label === "RelClause") {
      const relSubj = second.children[0]
      const relVerb = second.children[1]
      const subjText = relSubj === undefined ? "" : renderClauseNp(relSubj)
      const verbText = relVerb === undefined ? "" : renderClauseLeaf(relVerb)
      return `${renderClauseNp(first)} that ${subjText} ${verbText}`
    }
    if (second.label === "PP") {
      return `${renderClauseNp(first)} ${textOf(second)}`
    }
    if (
      node.children.length === 2 &&
      TagCategories[first.label] === "Adj" &&
      first.word === "buffalo" &&
      TagCategories[second.label] === "Noun" &&
      second.word === "buffalo"
    ) {
      return "bison from Buffalo"
    }
  }
  return node.children.map(renderClauseLeaf).join(" ")
}

function glossOf(
  tree: TreeNode,
  words: ReadonlyArray<string>,
  tags: ReadonlyArray<string>,
  lexicon: Record<string, Array<string>>
): string {
  const facts: Array<string> = []
  const subject = tree.children.length === 2 ? (tree.children[0] ?? null) : null
  const verbPhraseNode = tree.children[tree.children.length - 1]
  if (verbPhraseNode === undefined) return ""
  const verbLeaf = firstLeaf(verbPhraseNode, (tag) => TagCategories[tag] === "Verb")
  const verb = verbLeaf?.word ?? ""
  const object = verbPhraseNode.children.find((child) => child.label === "NP")
  const actor = subject === null ? "you" : textOf(subject)

  if (hasRelClause(tree) || isBuffaloSentence(words)) {
    const mainVerb = verbLeaf === null ? verb : renderClauseLeaf(verbLeaf)
    const objText = object === undefined ? "" : ` ${renderClauseNp(object)}`
    if (subject === null) {
      facts.push(`A command: (you) ${mainVerb}${objText}`)
    } else {
      const subjText = renderClauseNp(subject)
      const hasSubjRel = subject.children[1]?.label === "RelClause"
      const bridge = hasSubjRel ? (isBuffaloSentence(words) ? ", themselves " : ", ") : " "
      facts.push(`${subjText}${bridge}${mainVerb}${objText}`)
    }
    for (const attachment of attachmentsOf(tree)) {
      facts.push(ppGloss(attachment, actor, verb, object))
    }
    const text = facts.join("; ")
    return text.charAt(0).toUpperCase() + text.slice(1)
  }

  if (subject === null) {
    const objectSuffix = object === undefined ? "" : ` ${coreOf(object)}`
    facts.push(`A command: (you) ${verb}${objectSuffix}`)
  } else {
    const nouns = subject.children.filter((child) => TagCategories[child.label] === "Noun")
    if (nouns.length > 1) {
      facts.push(`“${textOf(subject)}” is one compound noun`)
    }
    const head = subject.children[0]
    if (head !== undefined && TagCategories[head.label] === "Gerund") {
      facts.push(`“${textOf(subject)}” is an activity`)
    } else if (
      head !== undefined &&
      TagCategories[head.label] === "Adj" &&
      (lexicon[(head.word ?? "").toLowerCase()]?.length ?? 1) > 1
    ) {
      facts.push(`“${head.word}” describes the ${coreOf(subject).replace(/^.*? /, "")}`)
    }
  }

  for (let wordIndex = 0; wordIndex < words.length; wordIndex++) {
    const word = words[wordIndex] ?? ""
    const tag = tags[wordIndex] ?? ""
    const options = lexicon[word.toLowerCase()] ?? []
    if (options.length > 1 && TagCategories[tag] === "Verb" && word === verb && subject !== null) {
      facts.push(`“${verb}” is the verb`)
    }
  }

  for (const attachment of attachmentsOf(tree)) {
    facts.push(ppGloss(attachment, actor, verb, object))
  }
  if (facts.length === 0) facts.push(`${actor} ${textOf(verbPhraseNode)}`)
  const text = facts.join("; ")
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function englishReport(
  specimen: "telescope" | "timeflies",
  sentence: string,
  lexiconText: string,
  maxBranches: number
): ParseReport {
  const lexicon = readLexicon(lexiconText)
  const words = wordsIn(sentence)
  if (words.length === 0) diagnose("Type a sentence to parse", null)
  if (words.length > MaxEnglishWords) diagnose(`At most ${MaxEnglishWords} words, please`, null)
  const depthCapped = Fx.shared(false)
  const run = explore(
    englishParser(words, lexicon, depthCapped),
    "all",
    () => ({ end: words.length, partition: "" }),
    maxBranches
  )
  const readings: Array<Reading> = []
  for (const parse of run.results) {
    if (readings.length >= ReadingLimit) break
    readings.push({
      tree: parse.tree,
      bracket: bracketOf(parse.tree),
      gloss: glossOf(parse.tree, words, parse.tags, lexicon),
      tags: [...parse.tags],
      value: null,
      attachments: attachmentsOf(parse.tree),
    })
  }
  const tokens: Array<Token> = words.map((text) => ({
    text,
    tags: lexicon[text.toLowerCase()] ?? ["Noun"],
    known: lexicon[text.toLowerCase()] !== undefined,
  }))
  return {
    specimen,
    tokens,
    readings,
    telemetry: { ...run.telemetry, depthCapped: depthCapped.value },
    regex: null,
  }
}

export interface EnglishGuestExports {
  readonly englishReport: typeof englishReport
}
