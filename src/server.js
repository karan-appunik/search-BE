const path =
  require("path");

const express =
  require("express");

const cors =
  require("cors");

const {
  corsOptions
} = require("./config/cors-config");

const connectDatabase =
  require("./config/database");

const internalProductRoutes =
  require("./routes/internal-product.routes");

const aiSearchRoutes =
  require("./routes/ai-search.routes");

const goalRoutes =
  require("./routes/goal.routes");

const statusRoutes =
  require("./routes/status.routes");

const planRoutes =
  require("./routes/plan.routes");

const internalInventoryRoutes =
  require("./routes/internal-inventory.routes");

const privacyRoutes =
  require("./routes/privacy.routes");

const internalBlogRoutes =
  require("./routes/internal-blog.routes");

const {
  ensureGoalIndexes
} = require("./services/goal/goal.service");

const {
  ensureBlogIndexes
} = require("./services/blog/blog.service");


const app =
  express();


const PORT =
  process.env.PORT || 5000;


// =========================================================
// CORS
// =========================================================

app.use(
  cors(corsOptions)
);


// =========================================================
// INTERNAL GOAL API
// =========================================================
//
// Mounted before the product-sync router so goal requests use
// their own small body limit and never pass through the 20mb
// product-sync parser.
//
// Authentication lives inside goal.routes.js.
// =========================================================

app.use(
  "/api/internal/goal",

  express.json({
    limit:
      "1mb"
  }),

  goalRoutes
);


// =========================================================
// INTERNAL STATUS API
// =========================================================

app.use(
  "/api/internal/status",

  express.json({
    limit:
      "1mb"
  }),

  statusRoutes
);


// =========================================================
// INTERNAL PLAN API (plan, monthly usage, AI switch)
// =========================================================

app.use(
  "/api/internal/plan",

  express.json({
    limit:
      "100kb"
  }),

  planRoutes
);


// =========================================================
// INTERNAL INVENTORY + PRIVACY WEBHOOKS
// =========================================================
//
// Authentication lives inside each routes file.
// =========================================================

app.use(
  "/api/internal/inventory",

  express.json({
    limit:
      "1mb"
  }),

  internalInventoryRoutes
);


app.use(
  "/api/internal/privacy",

  express.json({
    limit:
      "1mb"
  }),

  privacyRoutes
);


// =========================================================
// INTERNAL BLOG (dashboard writes, website reads)
// =========================================================

app.use(
  "/api/internal/blog",

  express.json({
    limit:
      "1mb"
  }),

  internalBlogRoutes
);


// =========================================================
// INTERNAL PRODUCT SYNC
// =========================================================

app.use(
  "/api/internal",

  express.json({
    limit:
      "20mb"
  }),

  internalProductRoutes
);


// =========================================================
// NORMAL JSON
// =========================================================

app.use(
  express.json({
    limit:
      "1mb"
  })
);


// =========================================================
// FAVICON (browser tab icon for api.askmerce.space)
// =========================================================

app.get(
  "/favicon.ico",

  (req, res) => {

    return res.sendFile(
      path.join(__dirname, "..", "public", "favicon.ico"),
      { maxAge: "7d" }
    );

  }
);


// =========================================================
// HEALTH
// =========================================================

app.get(
  "/api/health",

  (req, res) => {

    return res.status(
      200
    ).json({

      success:
        true,

      message:
        "Askmerce Backend is running"

    });

  }
);


// =========================================================
// ROUTES
// =========================================================

app.use(
  "/api/ai-search",
  aiSearchRoutes
);


// =========================================================
// START
// =========================================================

const startServer =
  async () => {

    try {

      await connectDatabase();


      console.log(
        "MongoDB connected"
      );


      /*
       * The unique { shop } index is what enforces one goal
       * per shop, so make sure it exists before serving.
       */
      await ensureGoalIndexes();

      // Unique blog URL slugs.
      await ensureBlogIndexes();


      app.listen(
        PORT,

        () => {

          console.log(
            `Backend running on http://localhost:${PORT}`
          );

        }

      );

    } catch (error) {

      console.error(
        "Failed to start backend:",
        error
      );


      process.exit(
        1
      );

    }

  };


startServer();