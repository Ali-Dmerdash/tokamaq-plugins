import { createServer } from "@tokamaq/sdk";
import schema from "./schema";

export const { query, mutation, action, internalAction, internalQuery, internalMutation } =
  createServer(schema);
