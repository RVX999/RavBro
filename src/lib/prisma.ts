import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as typeof globalThis & {
  ravbroPrisma?: PrismaClient;
};

export const prisma =
  globalForPrisma.ravbroPrisma ??
  new PrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.ravbroPrisma = prisma;
}
