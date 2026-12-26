// Runs only in the two disposable installers, with scripted ACP providers and a local repository.
// The runner kills the first process after the builder finishes and before anyone answers.
export async function recover(project, reopen, call, wait, view) {
  const resolved = v => v.graph?.[0]?.status === "completed" && v.graph[0].owner === null
    && v.plan[0].status === "completed" && v.plan[1].status === "pending"
    && v.workers[0].previousAttempt && !v.workers[0].canRestart && v.workers[0].report?.includes("429");
  const question = "Apply held file?";
  const pending = v => v.items.some(x => x.type === "card" && x.question === question && x.answer === null)
    && v.workers.length === 1 && v.workers[0].state === "done" && v.workers[0].files.includes("held.txt");
  if (reopen) {
    const rows = await call("list_threads",{changed:null});
    const waiting = rows.filter(row => row.status === "waiting");
    if (waiting.length !== 1 || rows.some(row => row.status === "running"))
      throw Error("Wrong waiting state after forced exit");
    const result = await view(waiting[0].meta.id);
    if (!pending(result) || !result.interrupted || result.turnRunning || result.queued.length
      || result.items.filter(x => x.type === "user").length !== 1)
      throw Error("A pending decision changed or replayed");
    const recovered = rows.find(row => row.meta.title.startsWith("say Recovery example"));
    if (!recovered || recovered.status !== "idle" || !resolved(await view(recovered.meta.id)))
      throw Error("A recovered task lost its status or failure history on reopen");
    return "Unanswered question restored, interrupted turn, no extra jobs";
  }

  const start = (...lines) => call("start_thread", {provider:"codex", project, message:lines.join("\n"),
    attachments:[], choice:{trust:"standard",model:null,thoughtLevel:null}});
  const tool = (name,args) => "Call the tool "+name+" of the MCP server named harness with arguments "+JSON.stringify(args);
  const run = (role,brief) => tool("delegate",{role,brief});
  const create = (name,body) => "Create a file named "+name+" containing exactly the text: "+body;
  const join = id => tool("wait_workers",{ids:[id]});
  const done = id => wait("completed reply",async () => {
    const result = await view(id);
    return !result.turnRunning && result.items.some(x => x.type === "turnEnded") && result;
  });
  await preview(project,call,wait,done);
  const lead = await start(run("builder",create("work.txt","green")),join("w1"),tool("accept_worker",{id:"w1"}),
    run("reviewer","say APPROVED"),join("w2"),"say Final");
  const {workers} = await done(lead);
  if (workers.length !== 2 || workers[0].state !== "done" || !workers[0].files.includes("work.txt")
    || workers[1].state !== "done" || workers[1].provider !== "claude" || workers[1].report !== "APPROVED")
    throw Error("Builder or reviewer result missing");
  const html = await done(await start(create("short.html","<h1>Hi</h1>"),"say HTML-only"));
  if (html.workers.length || !html.items.some(x => x.type === "agent" && x.text.includes("HTML-only")))
    throw Error("Short HTML request mixed with another thread");
  const plan = status => tool("write_task_list",{items:[
    {id:"read",text:"Read",status},{id:"check",text:"Check",dependsOn:["read"]}
  ]});
  const task = await start("say Recovery example",plan("pending"),
    tool("delegate",{role:"reader",brief:"which model",group:"read"}),join("w1"),"say Helper returned");
  const failed = await done(task);
  if (failed.workers.length !== 1 || failed.workers[0].state !== "failed" || !failed.workers[0].report?.includes("429"))
    throw Error("Failed helper did not surface");
  const status = async () => (await call("list_threads",{changed:null})).find(row => row.meta.id === task)?.status;
  await wait("failed task", async () => failed.graph?.[0]?.status === "failed" && await status() === "stuck");
  for (const step of ["in_progress","completed"]) {
    await call("send_message",{id:task,message:plan(step),attachments:[],other:false});
    await wait("lead takes over " + step, async () => {
      const current = await view(task);
      return !current.turnRunning && current.graph?.[0]?.status === step && await status() === "idle"
        && (step === "completed" ? resolved(current) : current.plan[0].status === "inProgress" && current.plan[1].status === "blocked");
    });
  }
  const id = await start(run("builder",create("held.txt","never apply")),join("w1"),
    tool("ask_user",{question,options:["Yes","No"]}),"say End");
  await wait("builder decision",async () => pending(await view(id)));
  return "HTML attachment inspected, builder and review, HTML-only reply, failed helper and open builder decision";
}

// Verify the installed app can serve and inspect an attachment through its real render protocol.
// Only the disposable page sends these signals. No picker selection or screen access here.
async function preview(project, call, wait, done) {
  const page = '<!doctype html><button style="position:fixed;inset:0">Test</button>';
  const attachment = await window.__TAURI_INTERNALS__.invoke("save_attachment",new TextEncoder().encode(page),
    {headers:{name:"checkout.html"}});
  const id = await call("start_thread", {provider:"codex",project,message:"say Sample checkout",
    attachments:[attachment],choice:{trust:"standard",model:null,thoughtLevel:null}});
  await done(id);
  (await wait("sample thread", () => document.querySelector('[aria-label="say Sample checkout"]'))).click();
  const buttons = root => [...root.querySelectorAll("button")];
  const header = await wait("sample thread header", () => {
    const title = document.querySelector("main header h1");
    return title?.textContent.trim() === "say Sample checkout" && title.closest("header");
  });
  (await wait("thread menu", () => header.querySelector('button[aria-label^="More"]'))).click();
  (await wait("preview menu item", () => [...document.querySelectorAll('[role="menuitem"]')]
    .find(el => el.textContent.trim() === "Preview the app"))).click();
  const panel = await wait("preview panel", () => document.querySelector('[aria-label="Thread preview"]'));
  const button = name => buttons(panel).find(el => el.textContent.includes(name));
  const frame = () => panel.querySelector('iframe[title="Preview target"]');
  let ready, picked;
  const receive = event => {
    if (!frame() || event.source !== frame().contentWindow) return;
    if (event.data?.type === "preview-counts") ready = event.data.channel;
    if (event.data?.type === "preview-picked" && event.data.channel === ready) picked = event.data.role;
  };
  window.addEventListener("message",receive);
  try {
    (await wait("saved HTML",() => button(".html"))).click();
    await wait("sandboxed page", () => ready);
    button("Inspect").click();
    await wait("input blocked", () => frame()?.hasAttribute("inert") && panel.querySelector('[aria-label="Select region"]'));
    frame().contentWindow.postMessage({type:"preview-pick",pin:"sample",channel:ready,x:80,y:60},"*");
    await wait("button in installed view", () => picked === "button");
    panel.querySelector('[aria-label="Close preview"]').click();
  } finally { window.removeEventListener("message",receive); }
}
