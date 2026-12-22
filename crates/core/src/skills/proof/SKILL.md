---
name: proof
description: Check that the work does what was asked and show the evidence, with what is still unconfirmed.
---
# Prove it in the conversation

The user wants to see that the work holds. Use the latest work in this conversation unless the request names something else. Answer in the user's language.

1. List what was asked for as short claims that can be shown true or false. Leave out claims nobody needs.
2. Check each claim now, against the code as it is. Run the project's own checks with run_check when they cover it. Otherwise run the program, the test or the query that would fail if the claim were false. An earlier result counts only if nothing it depends on has changed.
3. Prefer a before and after for a change in behaviour. For anything visible, take a screenshot and show it with show_media. For numbers, state how they were measured.
4. Do not change the code to make a claim pass. If a check fails, report it and say what it means.

Lead with the verdict in one sentence. Then give one line per claim: the claim, confirmed, failed or not confirmed, and what showed it. Quote only the output that decides the matter. Name what could not be checked and why. Never call something confirmed on the strength of reading the code alone, and never present an old result as a new one.

Keep it in the reply. Do not add report files to the project unless the user asks for them.
