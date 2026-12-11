import { PrismaClient } from "@prisma/client";

const prismaBase = new PrismaClient();

const prisma = prismaBase.$extends({
  query: {
    $allModels: {
      async create({ model, args, query }) {
        const now = new Date().toISOString().split(".")[0] + "Z";
        if (args.data) {
          args.data = { ...args.data, createdAt: now, updatedAt: now };
          if (model === "User" && !args.data.joinDate) {
            args.data.joinDate = now;
          }
        }
        return query(args);
      },
      async createMany({ model, args, query }) {
        const now = new Date().toISOString().split(".")[0] + "Z";
        if (args.data) {
          if (Array.isArray(args.data)) {
            args.data = args.data.map((item) => ({
              ...item,
              createdAt: now,
              updatedAt: now,
              joinDate:
                model === "User" && !item.joinDate ? now : item.joinDate,
            }));
          } else {
            args.data = { ...args.data, createdAt: now, updatedAt: now };
            if (model === "User" && !args.data.joinDate) {
              args.data.joinDate = now;
            }
          }
        }
        return query(args);
      },
      async update({ args, query }) {
        const now = new Date().toISOString().split(".")[0] + "Z";
        if (args.data) {
          args.data = { ...args.data, updatedAt: now };
        }
        return query(args);
      },
      async updateMany({ args, query }) {
        const now = new Date().toISOString().split(".")[0] + "Z";
        if (args.data) {
          args.data = { ...args.data, updatedAt: now };
        }
        return query(args);
      },
      async upsert({ model, args, query }) {
        const now = new Date().toISOString().split(".")[0] + "Z";
        if (args.create) {
          args.create = { ...args.create, createdAt: now, updatedAt: now };
          if (model === "User" && !args.create.joinDate) {
            args.create.joinDate = now;
          }
        }
        if (args.update) {
          args.update = { ...args.update, updatedAt: now };
        }
        return query(args);
      },
    },
  },
});

const CONNECT_RETRY_LIMIT = 12;
const INITIAL_RETRY_DELAY_MS = 1000;
const MAX_RETRY_DELAY_MS = 10000;

const delay = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const connectDB = async () => {
  let retryDelayMs = INITIAL_RETRY_DELAY_MS;

  for (let attempt = 1; attempt <= CONNECT_RETRY_LIMIT; attempt += 1) {
    try {
      await prismaBase.$connect();
      await prismaBase.$queryRaw`SELECT 1`;
      console.log("✅ PostgreSQL Connected via Prisma");
      return;
    } catch (error) {
      if (attempt === CONNECT_RETRY_LIMIT) {
        console.error(
          `❌ PostgreSQL was unavailable after ${CONNECT_RETRY_LIMIT} attempts: ${error.message}`,
        );
        throw error;
      }

      console.warn(
        `PostgreSQL unavailable (attempt ${attempt}/${CONNECT_RETRY_LIMIT}); retrying in ${retryDelayMs / 1000}s: ${error.message}`,
      );
      await delay(retryDelayMs);
      retryDelayMs = Math.min(retryDelayMs * 2, MAX_RETRY_DELAY_MS);
    }
  }
};

export { prisma };
export default connectDB;
