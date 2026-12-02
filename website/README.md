# Voxloom website

The static site is in dist. Its Windows download button links to the project's GitHub Releases page. The EXE, ZIP, cached models, and private audio belong outside the site source.

To preview the site locally, run from the project root:

    python -m http.server 7870 --bind 127.0.0.1 --directory website/dist

The Open Graph and X share cards use the canonical domain https://voxloom.rakibhq.xyz/. The image is dist/assets/voxloom-social.jpg (1200 × 630). It can be rendered again with design/render-social-card.cjs and Playwright.
