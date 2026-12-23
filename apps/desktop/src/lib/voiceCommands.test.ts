import { describe, expect, it } from "vitest";
import type { PendingDecision } from "@/contracts/PendingDecision";
import { answerCommand, sendCommand } from "./voiceCommands";

const card: PendingDecision = { id: "c1", question: "Where?", options: ["At checkout", "In settings"], recommended: "In settings", reviewInThread: false };
const pick = (answer: string, confirmed = false) => ({ kind: "pick", answer, confirmed });

describe("answers by voice", () => {
  it.each([
    ["Ett.", pick("At checkout")], ["1", pick("At checkout")], ["Alternativ två.", pick("In settings")],
    ["Den andra!", pick("In settings")], ["at checkout", pick("At checkout")], ["Det rekommenderade", pick("In settings")],
    ["Två, kör.", pick("In settings", true)], ["Svara: Bara på mobilen.", pick("Bara på mobilen.")],
    ["Hoppa över.", { kind: "skip" }],
  ])("%s", (said, command) => expect(answerCommand(said, card, null)).toEqual(command));

  it.each(["Tre", "Ja", "Nej", "två saker till", "ja men vänta", "svara tre", "jag tror ett", "kör", ""])
  ("leaves “%s” to the model when nothing is picked", said => expect(answerCommand(said, card, null)).toBeNull());

  it("confirms only a picked answer, and only as a whole utterance", () => {
    expect(answerCommand("Ja.", card, "At checkout")).toEqual({ kind: "confirm" });
    expect(answerCommand("Ångra", card, "At checkout")).toEqual({ kind: "undo" });
    expect(answerCommand("Ja, precis, jo", card, "At checkout")).toBeNull();
    expect(answerCommand("Ja", null, null)).toBeNull();
  });

  it("lets a number replace a picked answer", () => expect(answerCommand("två", card, "At checkout")).toEqual(pick("In settings")));

  it("takes a number as free text when there are no options", () =>
    expect(answerCommand("svara 3", { ...card, options: [], recommended: null }, null)).toEqual(pick("3")));

  it.each([
    ["Skicka.", null], ["Skicka det", null], ["Skicka utkast två", 1], ["send the draft", null], ["Skicka ett", 0],
  ])("sends on %s", (said, draft) => expect(sendCommand(said)).toEqual({ kind: "send", draft }));

  it.each(["Skicka inte det", "Skicka det till Anna", "Vi borde skicka det"])("does not send on %s", said => expect(sendCommand(said)).toBeNull());
});

it("knows the Swedish spelling a speech engine gives to send", () => {
  expect(sendCommand("sänd")).toEqual({ kind: "send", draft: null });
  expect(sendCommand("Sänd två.")).toEqual({ kind: "send", draft: 1 });
});
