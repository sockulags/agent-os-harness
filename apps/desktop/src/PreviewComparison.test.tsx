import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Compare } from "./pages/preview/Compare";
import { keep, forget, type Shot } from "./pages/preview/shelf";
import { patch, sizes } from "./pages/preview/model";
import { Recorder } from "./pages/preview/Recorder";
import * as capture from "./pages/preview/capture";
import * as recording from "./pages/preview/recording";
import { ThreadPreview } from "./pages/ThreadPreview";

const versions = new Set<string>();
function shot(thread: string, version: string): Shot {
  versions.add(version);
  const image = document.createElement("canvas");
  Object.assign(image,sizes.Phone);
  return {thread,version,title:"Same title",target:{kind:"window",id:"window-"+thread},image,size:sizes.Phone};
}

afterEach(() => {
  cleanup();
  versions.forEach(forget);
  versions.clear();
  vi.restoreAllMocks();
});

it("allows only explicit references between threads and keeps version comments independent", async () => {
  vi.spyOn(HTMLCanvasElement.prototype,"getContext").mockImplementation(function(this:HTMLCanvasElement) {
    return { canvas:this,drawImage:vi.fn() } as unknown as CanvasRenderingContext2D;
  });
  vi.spyOn(HTMLCanvasElement.prototype,"toDataURL").mockReturnValue("data:image/png;base64,AA==");
  const send = vi.fn(async (_text:string,_files?:File[]) => true);
  keep(shot("a","before"));
  keep(shot("b","after"));
  render(<Compare thread="b" send={send}/>);
  const left = within(screen.getByRole("region",{name:"A"}));
  const right = within(screen.getByRole("region",{name:"B"}));
  expect(left.queryByLabelText("Select region")).toBeNull();
  const pin = (panel: typeof left, text:string) => {
    const layer = panel.getByLabelText("Select region");
    const point = { pointerId:1,clientX:10,clientY:20,button:0 };
    fireEvent.pointerDown(layer,point);
    fireEvent.pointerUp(layer,point);
    fireEvent.change(panel.getByLabelText("Comment 1"),{target:{value:text}});
  };
  pin(right,"Right note");
  fireEvent.click(left.getByText("Use as a reference in this thread"));
  pin(left,"Left note");
  fireEvent.click(left.getByText("Send feedback"));
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  const [message,files] = send.mock.calls[0]!;
  expect(message).toMatch(/Reference only[\s\S]*window-a[\s\S]*View before[\s\S]*Left note/);
  expect(message).not.toMatch(/after|Right note|window-b/);
  expect(files).toEqual([]);
  expect(right.getByDisplayValue("Right note")).toBeTruthy();
  fireEvent.click(left.getByLabelText("Remove snapshot A"));
  expect(screen.queryByLabelText("Snapshot B")).toBeNull();
  expect(screen.queryByDisplayValue("Left note")).toBeNull();
});

it("bounds both memory and version count, without evicting an earlier snapshot", () => {
  for (let i=0;i<8;i++) keep(shot("a",String(i)));
  keep(shot("a","0"));
  expect(() => keep(shot("a","extra"))).toThrow(/space/);
  forget("0");
  const tooLarge = shot("a","large");
  Object.assign(tooLarge.image,{width:8000,height:4000});
  expect(() => keep(tooLarge)).toThrow(/space/);
  keep(shot("a","extra"));
});

it("turns a point into a crop within the lower right edge and preserves deliberate regions", () => {
  expect(patch({x:389,y:843,width:1,height:1},sizes.Phone)).toEqual({x:341,y:811,width:49,height:33});
  const region = {x:0,y:0,width:20,height:30};
  expect(patch(region,sizes.Phone)).toEqual(region);
});

it("stops a late window selection when the user has switched threads", async () => {
  const stop = vi.fn();
  let resolve!: (feed: recording.Feed) => void;
  const request = new Promise<recording.Feed>(done => { resolve = done; });
  vi.spyOn(capture,"windowStream").mockReturnValue(request);
  const {unmount} = render(<ThreadPreview thread="a" items={[]} send={vi.fn()} />);
  fireEvent.click(screen.getByText("A window on this computer"));
  unmount();
  resolve({stop} as unknown as recording.Feed);
  await waitFor(() => expect(stop).toHaveBeenCalledOnce());
});

it("records only on request, releases discarded clips and sends only the selected take", async () => {
  const send = vi.fn(async (_text:string,_files?:File[]) => true);
  const revoke = vi.spyOn(URL,"revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(URL,"createObjectURL").mockReturnValue("blob:fake");
  const selected = new Blob(["second take"],{type:"video/webm"});
  const record = vi.spyOn(recording,"record")
    .mockResolvedValueOnce(new Blob(["first"],{type:"video/webm"}))
    .mockResolvedValueOnce(selected);
  render(<Recorder thread="a" target={{kind:"window",id:"one"}} version="frozen01" size={sizes.Phone} send={send} onActive={vi.fn()}/>);
  expect(record).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Record"));
  fireEvent.click(await screen.findByText("Discard clip"));
  expect(send).not.toHaveBeenCalled();
  expect(revoke).toHaveBeenCalledWith("blob:fake");
  fireEvent.click(screen.getByText("Record"));
  fireEvent.change(await screen.findByLabelText("Recording comment"),{target:{value:"Look at this"}});
  fireEvent.click(screen.getByText("Send clip"));
  await waitFor(() => expect(screen.queryByText("Review recording")).toBeNull());
  expect(send).toHaveBeenCalledTimes(1);
  const [message,files] = send.mock.calls[0]!;
  expect(message).toMatch(/thread a[\s\S]*window one[\s\S]*View frozen01[\s\S]*Look at this/);
  expect(files).toHaveLength(1);
  expect(files?.[0]?.type).toBe("video/webm");
  expect(files?.[0]?.size).toBe(selected.size);
});

it("waits for the first isolated preview without accepting a later missing boundary", async () => {
  const controller = new AbortController();
  const video = {videoWidth:160,videoHeight:140};
  const source = {video,track:{readyState:"live"}} as unknown as recording.Feed;
  const area = {width:160,height:100};
  let reads = 0;
  const pixels = () => {
    const data = new Uint8ClampedArray(160*140*4);
    if (++reads === 2) {
      for (const top of [12,118]) for (let y=top; y<top+6; y++) for (let x=0; x<160; x++)
        data.set([[244,16,203],[24,234,104],[36,82,251],[254,213,18]][Math.floor(x/40)]!, (y*160+x)*4);
    }
    return {width:160,height:140,data};
  };
  vi.spyOn(HTMLCanvasElement.prototype,"getContext").mockImplementation(function(this:HTMLCanvasElement) {
    return {canvas:this,drawImage:vi.fn(),getImageData:pixels} as unknown as CanvasRenderingContext2D;
  });
  vi.useFakeTimers();
  try {
    const pending = capture.firstFrame(source,area,controller.signal);
    await vi.advanceTimersByTimeAsync(100);
    const frame = await pending;
    expect(frame.width).toBe(158);
    expect(reads).toBe(2);
    expect(() => capture.readFrame(source.video,area)).toThrow(/isolate/);
    controller.abort();
    await expect(capture.firstFrame(source,area,controller.signal)).rejects.toThrow(/unavailable/);
    expect(reads).toBe(3);
  } finally { vi.useRealTimers(); }
});
