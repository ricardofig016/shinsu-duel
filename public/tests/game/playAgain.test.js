import { jest } from "@jest/globals";
import { playAgain } from "../../game/playAgain.js";

const answer = (status, text) => ({ ok: status >= 200 && status < 300, status, text: async () => text });

describe("playAgain", () => {
  test("asks for the finished room's successor and goes to its address", async () => {
    const request = jest.fn(async () => answer(200, "NEXT01"));
    const navigate = jest.fn();

    expect(await playAgain("AB12CD", { request, navigate })).toEqual({ ok: true, roomCode: "NEXT01" });
    expect(request).toHaveBeenCalledWith("/game/AB12CD/play-again", { method: "POST" });
    expect(navigate).toHaveBeenCalledWith("/game/NEXT01");
  });

  test("a refusal stays on the page with the server's reason", async () => {
    const navigate = jest.fn();

    const outcome = await playAgain("AB12CD", { request: async () => answer(409, "Only a bot room can be played again."), navigate });

    expect(outcome).toEqual({ ok: false, message: "Only a bot room can be played again." });
    expect(navigate).not.toHaveBeenCalled();
  });

  test("an unreachable server is reported, not thrown", async () => {
    const outcome = await playAgain("AB12CD", {
      request: async () => {
        throw new TypeError("fetch failed");
      },
      navigate: jest.fn(),
    });

    expect(outcome.ok).toBe(false);
    expect(outcome.message).toMatch(/Could not reach the server/);
  });
});
