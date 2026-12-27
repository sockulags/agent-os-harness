import { afterEach, expect, it, vi } from "vitest";
import { locate, windowStream } from "./pages/preview/capture";
import { issueCounts, reportedControl } from "./pages/preview/inspect";
import { feedback, sizes, sources } from "./pages/preview/model";

afterEach(() => vi.unstubAllGlobals());

it.each(["monitor","browser",undefined])("refuses a %s surface before reading frames", async surface => {
  const stop = vi.fn();
  const track = {getSettings:() => ({displaySurface:surface}),stop};
  const getDisplayMedia = vi.fn(async () => ({getVideoTracks:() => [track], getTracks:() => [track]}));
  vi.stubGlobal("navigator",{mediaDevices:{getDisplayMedia}});
  await expect(windowStream(new AbortController().signal)).rejects.toThrow("one application window");
  expect(getDisplayMedia).toHaveBeenCalledWith(expect.objectContaining({audio:false}));
  expect(stop).toHaveBeenCalledOnce();
});

it("discards a late picker result if the thread has closed", async () => {
  const stop = vi.fn();
  const track = {getSettings:() => ({displaySurface:"window"}),stop};
  const getDisplayMedia = vi.fn(async () => ({getVideoTracks:() => [track], getTracks:() => [track]}));
  vi.stubGlobal("navigator",{mediaDevices:{getDisplayMedia}});
  const controller = new AbortController();
  const request = windowStream(controller.signal);
  controller.abort();
  await expect(request).rejects.toThrow();
  expect(stop).toHaveBeenCalledOnce();
});

it.each([1, 1.25, 2])("crops only the bounded preview at scale %s, rejecting changed or ambiguous surfaces", scale => {
  const width = 410, height = 302;
  const data = new Uint8ClampedArray(width * height * 4);
  const frame = {width,height,data} as ImageData;
  const mark = (top:number) => {
    for (let y=top; y<top+6; y++) for (let x=0; x<160*scale; x++) {
      data.set([[244,16,203],[24,234,104],[36,82,251],[254,213,18]][Math.floor(x / (40*scale))]!, (y*width+x+42)*4);
    }
  };
  const size = {width:160,height:100};
  mark(21);
  expect(locate(frame,size)).toBeUndefined();
  mark(27+100*scale);
  expect(locate(frame,size)).toEqual({x:43,y:28,width:160*scale-2,height:100*scale-2});
  expect(locate(frame,sizes.Phone)).toBeUndefined();
  mark(260);
  expect(locate(frame,size)).toBeUndefined();
});

it("uses only a known role covering the clicked point, excluding content and credentials", () => {
  const sensitive = {errors:1,resources:2,console:"Bearer secret",url:"https://site?token=secret",headers:{Cookie:"secret"}};
  const region = { x:10,y:15,width:32,height:32 };
  const pin = {id:"1",region:{x:12,y:18,width:1,height:1},comment:"Move this"};
  const size = sizes.Phone;
  const report = {...region,...sensitive,role:"button"};
  for (const bad of [{role:"secret"}, {x:23}, {y:-10}, {width:999}, {height:NaN}]) {
    expect(reportedControl({...report,...bad},pin,size)).toBe(pin);
  }
  const picked = reportedControl(report,pin,size);
  expect(picked.region).toEqual(region);
  const text = feedback("abc",{kind:"prototype",id:"v1",title:"secret"},{version:"v1",size,pins:[picked]},[issueCounts(sensitive)]);
  expect(text).toContain("reported button");
  expect(text).toContain("2 resource failures");
  expect(text).not.toContain("secret");
});

it("finds HTML once in folded history, even on Windows, keeping file paths separate from titles", () => {
  const path = "C:\\work\\prototype.HTM";
  const file = {path,kind:"file",bytes:420} as const;
  const user = {type:"user",attachments:[file],text:"Open",steered:false,at:""} as const;
  const items = [{...user, attachments:[file, {...file, path:"nested.html"}]}];
  expect(sources([{...user, attachments:[file]}, {type:"turn",summary:"",seconds:1,inputTokens:0,outputTokens:0,items}]))
    .toEqual([{path:"nested.html",title:"nested.html"},{path,title:"prototype.HTM"}]);
});
