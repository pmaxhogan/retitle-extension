import { describe, expect, it } from "vitest";
import { Limiter } from "../../../src/background/limiter.ts";
import { deferred, settle } from "./helpers.ts";

describe("Limiter", () => {
  it("runs at most `max` tasks at once and starts the next as one ends", async () => {
    const limiter = new Limiter(2, 10);
    const gates = [deferred<string>(), deferred<string>(), deferred<string>()];
    const started: number[] = [];
    const results = gates.map((gate, i) =>
      limiter.run(
        () => {
          started.push(i);
          return gate.promise;
        },
        () => "dropped",
      ),
    );
    await settle(2);
    expect(started).toEqual([0, 1]);
    expect(limiter.running).toBe(2);
    expect(limiter.waiting).toBe(1);
    gates[0]!.resolve("a");
    await settle(2);
    expect(started).toEqual([0, 1, 2]);
    gates[1]!.resolve("b");
    gates[2]!.resolve("c");
    expect(await Promise.all(results)).toEqual(["a", "b", "c"]);
    expect(limiter.running).toBe(0);
  });

  it("drops the oldest waiting task when the queue is full", async () => {
    const limiter = new Limiter(1, 2);
    const gate = deferred<string>();
    const ran: string[] = [];
    const task = (name: string) => () => {
      ran.push(name);
      return name === "first" ? gate.promise : Promise.resolve(name);
    };
    const first = limiter.run(task("first"), () => "dropped-first");
    const second = limiter.run(task("second"), () => "dropped-second");
    const third = limiter.run(task("third"), () => "dropped-third");
    const fourth = limiter.run(task("fourth"), () => "dropped-fourth");
    expect(await second).toBe("dropped-second");
    gate.resolve("first");
    expect(await Promise.all([first, third, fourth])).toEqual(["first", "third", "fourth"]);
    expect(ran).toEqual(["first", "third", "fourth"]);
  });

  it("passes a rejection on and keeps going", async () => {
    const limiter = new Limiter(1, 2);
    const bad = limiter.run(
      () => Promise.reject(new Error("boom")),
      () => 0,
    );
    const next = limiter.run(
      () => Promise.resolve(7),
      () => 0,
    );
    await expect(bad).rejects.toThrow("boom");
    expect(await next).toBe(7);
  });

  it("survives a task that throws before it returns a promise", async () => {
    const limiter = new Limiter(1, 2);
    const bad = limiter.run(
      () => {
        throw new Error("sync");
      },
      () => 0,
    );
    await expect(bad).rejects.toThrow("sync");
    expect(limiter.running).toBe(0);
  });
});
