"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { HttpError, requirePage } from "@/lib/auth";
import { kickBuild } from "@/lib/practice/build";
import { requestSet } from "@/lib/practice/request";

const NOTICE: Record<number, string> = { 429: "limit", 409: "writing", 503: "unavailable", 404: "gone", 400: "cannot" };

/**
 * The student asks for practice on the lessons ticked in the form: one lesson,
 * or several from one class for a review. He is taken to the set's page, where
 * it is written while he waits or after he leaves.
 */
export async function makePractice(form: FormData) {
  const profile = await requirePage("student");
  const back = String(form.get("back") ?? "");
  const home = /^\/lessons(\/review)?(\?[\w=&%.-]*)?$/.test(back) ? back : "/lessons";
  const ids = z.array(z.string().uuid()).safeParse(form.getAll("lesson").map(String));
  let to: string;
  try {
    if (!ids.success) throw new HttpError(400, "Pick at least one lesson.");
    const { set, created } = await requestSet(profile, ids.data, { fresh: form.get("fresh") === "1" });
    // Writing starts in a server call of its own; the set's page starts it too if this did not get through.
    if (created) await kickBuild(set.id);
    to = `/practice/sets/${set.id}`;
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    to = `${home}${home.includes("?") ? "&" : "?"}notice=${NOTICE[e.status] ?? "cannot"}`;
  }
  redirect(to);
}
