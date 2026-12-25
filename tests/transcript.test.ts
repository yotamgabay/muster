import { describe, expect, it } from "vitest";
import { clock, decode, parseTranscript } from "@/lib/meetings/parse";

const read = (s: string) => {
  const t = parseTranscript(s);
  return t && { ...t, lines: t.lines.map((l) => [t.voices[l.voice], l.at, l.text]) };
};

describe("transcript files", () => {
  it("reads segments wherever a JSON export keeps them", () => {
    const segments = [
      { start: 0, end: 2.5, text: " שלום לכולם ", speaker: "SPEAKER_00", words: [{ word: "שלום" }] },
      { start: 3, end: 4, text: "נתחיל עם ה-deploy", speaker: "SPEAKER_01" },
    ];
    const want = [
      ["SPEAKER_00", 0, "שלום לכולם"],
      ["SPEAKER_01", 3, "נתחיל עם ה-deploy"],
    ];
    for (const file of [segments, { segments }, { result: { utterances: segments } }])
      expect(read(JSON.stringify(file))?.lines).toEqual(want);
    expect(read(JSON.stringify(segments))?.seconds).toBe(4);
  });
  it("reads whisper.cpp milliseconds, clock strings and numbered speakers", () => {
    const file = {
      transcription: [{ offsets: { from: 1500, to: 2000 }, text: "One" }],
    };
    expect(read(JSON.stringify(file))?.lines).toEqual([["", 1.5, "One"]]);
    expect(read(JSON.stringify([{ start: "00:01:05,500", text: "Two", speaker: 2 }]))?.lines).toEqual([
      ["Speaker 2", 65.5, "Two"],
    ]);
  });
  it("reads SRT with names, and leaves a cue without one unknown", () => {
    const srt =
      "\ufeff1\r\n00:00:01,000 --> 00:00:02,000\r\n\u200f[דובר 1] בוקר טוב\r\n\r\n2\r\n00:00:02,500 --> 00:00:04,000\r\nדובר 2: היי\r\nמה קורה\r\n\r\n3\r\n00:00:20,000 --> 00:00:21,000\r\nNote: this is not a person\r\n";
    expect(read(srt)?.lines).toEqual([
      ["דובר 1", 1, "בוקר טוב"],
      ["דובר 2", 2.5, "היי מה קורה"],
      ["", 20, "Note: this is not a person"],
    ]);
  });
  it("reads VTT voices and drops its other tags and header", () => {
    const vtt =
      "WEBVTT\n\nNOTE made by a tool\n\n00:01.000 --> 00:02.000 align:start\n<v Dana Okafor>Hi <i>all</i></v>\n";
    expect(read(vtt)?.lines).toEqual([["Dana Okafor", 1, "Hi all"]]);
  });
  it("reads the usual plain text layouts", () => {
    const want = [
      ["Speaker 1", 5, "Hello"],
      ["Speaker 2", 9, "Hi: you"],
    ];
    for (const txt of [
      "[00:00:05] Speaker 1: Hello\n[00:00:09] Speaker 2: Hi: you",
      "[00:00:05 - 00:00:08] Speaker 1: Hello\n[00:00:09 - 00:00:10] Speaker 2: Hi: you",
      "Speaker 1 (00:05): Hello\nSpeaker 2 (00:09): Hi: you",
      "Speaker 1  00:00:05\nHello\n\nSpeaker 2  00:00:09\nHi: you",
      "00:05 Speaker 1\nHello\n00:09 Speaker 2\nHi: you",
    ])
      expect(read(txt)?.lines, txt).toEqual(want);
    expect(read("Dana: one\nNoor: two\nDana: three\nNoor: four")?.voices).toEqual(["Dana", "Noor"]);
  });
  it("joins what one voice says in a row, but not across a long pause", () => {
    const s = (start: number, text: string) => ({ start, end: start + 1, text, speaker: "A" });
    expect(read(JSON.stringify([s(0, "a"), s(2, "b"), s(60, "c")]))?.lines).toEqual([
      ["A", 0, "a b"],
      ["A", 60, "c"],
    ]);
  });
  it("finds nothing in empty and unrelated files", () => {
    for (const s of ["", "  ", "{}", "[]", '{"segments":[{"text":" "}]}', "WEBVTT"]) {
      const t = parseTranscript(s);
      expect(t === null || t.voices.every((v) => v === ""), s).toBe(true);
    }
    expect(parseTranscript('{"segments":[]}')).toBeNull();
  });
  it("decodes UTF-16 and the old Hebrew code page", () => {
    expect(decode(new Uint8Array([0xff, 0xfe, 0xe9, 0x05]))).toBe("ש".replace("ש", "\u05e9"));
    expect(decode(new Uint8Array([0xf9, 0xec, 0xe5, 0xed]))).toBe("שלום");
    expect(clock("1:02:03.5")).toBe(3723.5);
  });
});
