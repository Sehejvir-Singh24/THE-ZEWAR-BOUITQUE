# Zewar Boutique & Zewar AI Stylist 💍✨

A modern, full-stack e-commerce platform for a premium jewelry boutique, featuring **Zewar AI**—an advanced multimodal AI personal stylist.

This project showcases a production-ready e-commerce architecture tightly integrated with a cutting-edge Retrieval-Augmented Generation (RAG) pipeline to provide personalized shopping experiences.

---

## 🌟 The Star Feature: Zewar AI Stylist

**Zewar AI** isn't just a chatbot; it's a multimodal AI stylist that understands context, style, and visual aesthetics.

*   **Multimodal RAG Pipeline:** Users can upload a photo of their outfit. The AI (powered by **Gemini 3.1 Flash-Lite**) analyzes the clothing style, color, and occasion to recommend the perfect jewelry match.
*   **Vector Search Matching:** Product descriptions and metadata are embedded using `gemini-embedding-2` and stored in **MongoDB Atlas**. The AI uses `$vectorSearch` to find semantically matching products in real-time.
*   **AI Concept Previews:** Once a recommendation is made, Zewar AI dynamically generates a visual preview using **Pollinations.ai**, showing the user an on-the-fly concept of how the jewelry pairs with their outfit.
*   **Beautiful UI:** The chat widget features premium aesthetics with glassmorphism, aurora backgrounds, and smooth micro-animations, providing a high-end luxury feel.

---

## 🛒 Full-Stack E-Commerce Features

Beyond the AI, Zewar Boutique is a complete e-commerce solution:

*   **Custom Admin Panel:** A secure dashboard to manage products, view orders, and track revenue analytics.
*   **Secure Checkout & Payments:** Integrated with **Razorpay** for seamless payment processing with HMAC SHA-256 signature validation.
*   **Real-time Cart & Stock Management:** Cart state persists in local storage, with real-time stock validation during checkout.
*   **Authentication Gate:** OTP and password-based login flows.
*   **Dynamic Product Pages:** Image zoom, accordions, and related product carousels.

---

## 🛠️ Tech Stack

**Frontend:**
*   Vanilla HTML5, CSS3, JavaScript (ES6+)
*   Custom Design System (HSL tokens, CSS variables, Glassmorphism)

**Backend:**
*   Node.js & Express.js
*   RESTful API Architecture

**Database & AI:**
*   MongoDB Atlas (Document storage & Vector Database)
*   Mongoose ODM
*   Google Generative AI (Gemini 3.1 Flash-Lite & Embeddings)
*   Pollinations.ai (Image Generation)

**Payments:**
*   Razorpay API

---

## 🚀 Getting Started

### Prerequisites
*   Node.js (v18+)
*   MongoDB Atlas account (with Vector Search index configured)
*   Google Gemini API Key
*   Razorpay Account (Test credentials)

### Installation

1.  **Clone the repository**
    ```bash
    git clone https://github.com/yourusername/zewar-boutique-ai-stylist.git
    cd zewar-boutique-ai-stylist
    ```

2.  **Install dependencies**
    ```bash
    npm install
    ```

3.  **Environment Setup**
    Create a `.env` file in the root directory and add the following keys:
    ```env
    PORT=3000
    MONGODB_URI=your_mongodb_connection_string
    GEMINI_API_KEY=your_gemini_api_key
    RAZORPAY_KEY_ID=your_razorpay_key_id
    RAZORPAY_KEY_SECRET=your_razorpay_key_secret
    ```
    *Note: Never commit your `.env` file to version control.*

4.  **Run the Server**
    ```bash
    npm start
    ```
    The application will run on `http://localhost:3000`.

---

## Instagram publishing

1. In the [Meta developer dashboard](https://developers.facebook.com/apps/), configure **Instagram API with Instagram Login** for the boutique's Business or Creator account. Add the account to the app as appropriate and authorize `instagram_business_basic` and `instagram_business_content_publish`. Use Standard Access for an account you own or manage and have added to the app. If Meta requires Advanced Access for your setup, complete App Review before enabling posting. Use the account ID from the Instagram API and a long-lived Instagram user access token from that same app and account. See [Meta's publishing guide](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/content-publishing).
2. Set the following on **Render**, or in a local ignored `.env` for development. Deploy the Netlify proxy configuration with the admin frontend. For another backend hostname, update the proxy destination in `netlify.toml`.

   | Setting | Value |
   | --- | --- |
   | `NODE_ENV` | `production` on Render for HTTPS-only session cookies |
   | `ADMIN_PASSWORD` | A new unique password, at least 16 characters |
   | `ADMIN_SESSION_SECRET` | A random secret, at least 32 characters |
   | `INSTAGRAM_ACCOUNT_ID` | Numeric professional account ID |
   | `INSTAGRAM_ACCESS_TOKEN` | Authorized Instagram user token |
   | `INSTAGRAM_API_VERSION` | Supported Graph API version from the Meta app dashboard, including the `v` prefix |
   | `INSTAGRAM_ENABLED` | Set to `true` when ready to publish |

3. Sign into the admin from the Netlify site. Use a single explicitly selected product for a live smoke test. Check the preview, save, then verify the post and caption on Instagram. Use an isolated MongoDB database with mocked Meta for development. Keep posting disabled on any instance that should not process real jobs.
4. Refresh or replace the token for the **same account** before expiry. After updating the Render environment, use **Retry Instagram** for affected products. **Check Instagram** only checks a previously attempted publish. If the result stays unknown, confirm it in Instagram before posting manually. A recovered published container can show as published without a link when Meta did not return a media ID.

An eligible product needs 1–5 uploaded Cloudinary images and a nonblank description of at most 2,200 characters. The website still saves products with Instagram validation errors. Background jobs resume when the Render process is running. Adding a product with the checkbox cleared or editing a product does not queue a post.

Run the focused checks with `node --test instagram.test.js`.

## 🧠 Architecture Overview

If you want to dive deeper into how the database, routing, and AI integration works, check out the [CODEBASE_EXPLAINER.md](./CODEBASE_EXPLAINER.md) included in this repository.
