import { createServer } from "@tokamaq/sdk";
import schema from "./schema";

export const { query, mutation, internalAction, internalQuery, internalMutation } =
  createServer(schema);
