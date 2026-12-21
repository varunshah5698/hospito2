import { action, internalMutation, internalQuery, query } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { api, internal } from "./_generated/api";

function slugify(input: string) {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Deterministic demo login email for a hospital, e.g. kokilaben-hospital-8mfz3c@goldenhour.demo */
function hospitalLoginEmail(name: string, id: string) {
  const base = slugify(name).slice(0, 26).replace(/-+$/g, "") || "hospital";
  return `${base}-${id.slice(-5)}@goldenhour.demo`;
}

/**
 * Public directory of active Mumbai hospitals with the demo login email each
 * one uses on the hospital availability desk. No secrets: the shared demo
 * password is the public NEXT_PUBLIC_DEMO_PASSWORD shown on the public page.
 */
export const hospitalDirectory = query({
  args: {},
  handler: async (ctx) => {
    const hospitals = await ctx.db
      .query("hospitals")
      .withIndex("by_name")
      .order("asc")
      .collect();
    return hospitals
      .filter((h) => h.isActive)
      .map((h) => ({
        id: h._id,
        name: h.name,
        shortName: h.shortName ?? null,
        locality: h.locality ?? null,
        wardCode: h.wardCode ?? null,
        type: h.hospitalType,
        loginEmail: hospitalLoginEmail(h.shortName ?? h.name, h._id),
      }));
  },
});

export const hospitalForLogin = internalQuery({
  args: { hospitalId: v.id("hospitals") },
  handler: async (ctx, { hospitalId }) => {
    const h = await ctx.db.get(hospitalId);
    if (!h || !h.isActive) return null;
    return {
      id: h._id,
      name: h.name,
      shortName: h.shortName ?? null,
      locality: h.locality ?? null,
    };
  },
});

export const attachHospitalLogin = internalMutation({
  args: {
    userId: v.string(),
    email: v.string(),
    fullName: v.string(),
    hospitalId: v.id("hospitals"),
  },
  handler: async (ctx, { userId, email, fullName, hospitalId }) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, { fullName, email, isDemo: true, isActive: true, updatedAt: now });
    } else {
      await ctx.db.insert("profiles", {
        userId,
        fullName,
        email,
        isActive: true,
        isDemo: true,
        createdAt: now,
        updatedAt: now,
      });
    }
    const roles = await ctx.db
      .query("userRoles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    if (!roles.some((r) => r.role === "hospital_emergency_team")) {
      await ctx.db.insert("userRoles", { userId, role: "hospital_emergency_team", createdAt: now });
    }
    const links = await ctx.db
      .query("hospitalUsers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    if (!links.some((l) => l.hospitalId === hospitalId)) {
      await ctx.db.insert("hospitalUsers", {
        userId,
        hospitalId,
        title: "Emergency Physician",
        createdAt: now,
      });
    }
    return { ok: true };
  },
});

/**
 * Demo helper: ensures a hospital availability-desk login exists for any
 * active Mumbai hospital and returns its email. The account is created on
 * first use with the public demo password; an existing account is returned
 * unchanged (its password is never reset here).
 */
export const ensureHospitalLogin = action({
  args: { hospitalId: v.id("hospitals"), password: v.string() },
  handler: async (ctx, { hospitalId, password }): Promise<{ email: string; created: boolean }> => {
    if (password.length < 8) {
      throw new ConvexError("Demo password must be at least 8 characters");
    }
    const hospital = await ctx.runQuery(internal.demo.hospitalForLogin, { hospitalId });
    if (!hospital) throw new ConvexError("Hospital not found or inactive");
    const email = hospitalLoginEmail(hospital.shortName ?? hospital.name, hospital.id);
    const existing = await ctx.runQuery(internal.seed.findProfile, { email });
    if (existing) return { email, created: false };

    const result = await ctx.runMutation(api.auth.signUpWithUsernamePassword, {
      username: email,
      password,
    });
    if (result.status !== "complete") {
      throw new ConvexError(
        `Could not create the demo login for this hospital (${JSON.stringify(result.userError)})`,
      );
    }
    await ctx.runMutation(internal.demo.attachHospitalLogin, {
      userId: result.tokens.userId,
      email,
      fullName: `${hospital.shortName ?? hospital.name} Emergency Desk`,
      hospitalId,
    });
    return { email, created: true };
  },
});
