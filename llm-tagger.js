import fetch from "node-fetch"
import { generateTags } from "./tagger.js"

const BASE_URL = (process.env.LLM_BASE_URL || process.env.OLLAMA_BASE_URL || "http://localhost:11434").replace(/\/+$/, "")
const MODEL = process.env.LLM_MODEL || process.env.OLLAMA_MODEL || "gemma4"
const TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS) || 120000

const SYSTEM_PROMPT = `You are a bookmark tagging assistant. Read the following page content and suggest 5-10 relevant tags and one category for it.
Respond in JSON format only, no other text:
{"tags": ["tag1", "tag2", ...], "category": "single_category"}`

function parseResponse(text)
{
  if (typeof text !== "string")
  {
    return null
  }

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const body = fenced ? fenced[1] : text
  const start = body.indexOf("{")
  const end = body.lastIndexOf("}")

  if (start === -1 || end <= start)
  {
    return null
  }

  try
  {
    return JSON.parse(body.slice(start, end + 1))
  }
  catch
  {
    return null
  }
}

export async function generateTagsLLM(content, title, url)
{
  if (typeof content !== "string" || content.length === 0)
  {
    return generateTags(content)
  }

  const userMessage = `Title: ${title || "untitled"}\nURL: ${url || "unknown"}\n\nContent:\n${content.slice(0, 3000)}`

  try
  {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS)

    const res = await fetch(`${BASE_URL}/v1/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        stream: false,
        temperature: 0,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userMessage }
        ]
      })
    })

    clearTimeout(timeoutId)

    if (!res.ok)
    {
      console.warn(`[WARN] LLM returned HTTP ${res.status}, falling back to basic tagging`)
      return generateTags(content)
    }

    const data = await res.json()
    const text = data.choices?.[0]?.message?.content || data.message?.content || ""
    const parsed = parseResponse(text)

    if (!parsed || !Array.isArray(parsed.tags) || typeof parsed.category !== "string")
    {
      throw new Error("Invalid response shape from LLM")
    }

    return {
      tags: parsed.tags.slice(0, 10),
      category: parsed.category
    }
  }
  catch (err)
  {
    if (err.name === "AbortError")
    {
      console.warn("[WARN] LLM request timed out, falling back to basic tagging")
    }
    else
    {
      console.warn(`[WARN] LLM request failed: ${err.message}, falling back to basic tagging`)
    }
    return generateTags(content)
  }
}
