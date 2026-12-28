import type { ThreadItem } from "../contracts/ThreadItem";
import { unpack } from "./projects/feedback";
import { fromChat, isNews } from "./projects/news";

function language(text: string) {
  if (/[åäö]|\b(jag|hur|det|och|kan du|visa|gick|vill|har|testerna|funkar|finns|blev|vad|den|ska|fixa|rollerna|med)\b/i.test(text)) return "sv";
  if (/\b(the|how|why|a|is|are|can|what|show|please|failed|tests|passed|was|were|we|it|you|which|has|fixed|did|and|this|i)\b/i.test(text)) return "en";
}

// Only suggest questions from a fixed vocabulary. Never copy instructions from a reply.
export function nextMessage(items: ThreadItem[]) {
  let reply;
  let request = "";
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (!reply) {
      if (item.type === "setting" || item.type === "runEnded" || item.type === "turnEnded") continue;
      if (item.type !== "agent" || !item.text.trim()) return;
      reply = item;
    } else if (item.type === "user" && !isNews(item.text) && fromChat(item.text) === null) {
      request = unpack(item.text).text.slice(0, 500);
      break;
    }
  }
  if (!reply) return;
  const answer = reply.text.slice(-2000).replace(/\x60{3}[^]*?\x60{3}/g, "");
  const lang = language(request) ?? language(answer);
  if (!lang) return;
  const ask = (sv: string, en: string) => ({ text: lang === "sv" ? sv : en, lang, at: reply.at });
  if (/misslyck|felmeddelande|fallerar|krasch|gick inte|failed|failing|crash|error\b/i.test(answer))
    return ask("Vad orsakar felet?", "What caused the failure?");
  if (/återstår|inte testat|inte verifier|untested|unverified|still needs|not tested/i.test(answer))
    return ask("Hur kan vi verifiera det?", "How can we verify it?");
  if (/alternativ|förslag|options|approaches|alternatives|recommend/i.test(answer))
    return ask("Vilket alternativ föredrar du?", "Which option do you prefer?");
  if (/\btest(er|erna|s)?\b|kontroller|checks\b/i.test(answer))
    return ask("Vilka fall saknar test?", "Which cases are still untested?");
  if (/release|publicera|släppt|published|deployed/i.test(answer))
    return ask("Vad ingår i versionen?", "What changed in this release?");
  if (reply.diffs.length || /ändra|fixa|rättat|updated|fixed|changed/i.test(answer))
    return ask("Hur testade du ändringen?", "How did you test the change?");
  if (/\bplan|steg|steps/i.test(answer))
    return ask("Vilka risker ser du i planen?", "What risks do you see in the plan?");
  if (/roller|roles/i.test(answer + " " + request))
    return ask("Hur väljs rollerna?", "How are roles selected?");
  return ask("Kan du ge ett konkret exempel?", "Can you give a concrete example?");
}
