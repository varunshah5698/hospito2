import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { isDispatch, requireUser } from "./lib/authz";

export const createHazard = mutation({
  args: {
    hazardType: v.union(
      v.literal("waterlogging"),
      v.literal("flooding"),
      v.literal("road_closure"),
      v.literal("accident"),
      v.literal("congestion"),
      v.literal("construction"),
      v.literal("other"),
    ),
    severity: v.union(
      v.literal("low"),
      v.literal("moderate"),
      v.literal("high"),
      v.literal("impassable"),
    ),
    title: v.string(),
    description: v.optional(v.string()),
    lat: v.number(),
    lon: v.number(),
    affectedRadiusM: v.number(),
    corridorKey: v.optional(v.string()),
    wardCode: v.optional(v.string()),
    isSimulated: v.boolean(),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    if (!isDispatch(user)) throw new Error("Not authorized");
    const now = Date.now();
    const hazardId = await ctx.db.insert("roadHazards", {
      hazardType: args.hazardType,
      severity: args.severity,
      title: args.title,
      description: args.description,
      lat: args.lat,
      lon: args.lon,
      affectedRadiusM: args.affectedRadiusM,
      corridorKey: args.corridorKey,
      wardCode: args.wardCode,
      status: "active",
      source: args.isSimulated ? "simulated" : "manual",
      sourceName: args.isSimulated ? "dispatcher_simulation" : "dispatcher_report",
      reportedBy: user.userId,
      reportedByLabel: user.profile?.fullName ?? user.userId,
      reportedAt: now,
      createdAt: now,
      updatedAt: now,
      validUntil: args.isSimulated ? now + 3600000 : undefined,
    });
    return hazardId;
  },
});

export const listActiveHazards = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("roadHazards").filter((q) => q.eq(q.field("status"), "active")).collect();
  },
});

export const clearHazard = mutation({
  args: { hazardId: v.id("roadHazards") },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    if (!isDispatch(user)) throw new Error("Not authorized");
    const now = Date.now();
    await ctx.db.patch(args.hazardId, { status: "cleared", clearedAt: now, updatedAt: now });
  },
});
