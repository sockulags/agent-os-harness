import type { QuestionSet } from "../contracts/QuestionSet";

/** `?questions` previews spec 102: several questions on one card, in a thread and in a project. */
export const questionsShown = () => new URLSearchParams(window.location.search).has("questions");

export const SAMPLE_SET: QuestionSet = {
  questions: [
    { question: "Where should customers pick a saved address?", options: ["At checkout", "On the account page", "In both places"], recommended: "At checkout" },
    { question: "How many addresses can a customer save?", options: ["Up to ten", "Only one", "As many as they like"], recommended: "Up to ten" },
    { question: "What happens to old orders when an address is removed?", options: ["The order keeps the address", "It is removed there too", "The address cannot be removed"], recommended: "The order keeps the address" },
    { question: "When should guests be asked to save?", options: ["After the purchase", "Before they pay", "Never"], recommended: "After the purchase" },
  ],
};

export const SAMPLE_WORKER_SET: QuestionSet = { ...SAMPLE_SET, from: "The reviewer (w2)", questions: SAMPLE_SET.questions.slice(0, 2) };
