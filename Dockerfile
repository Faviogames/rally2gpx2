FROM node:24

# Chrome flags passed to patchright's Chromium. Running as root in the image
# requires --no-sandbox; add more as a comma-separated list, keeping it.
ARG PUPPETEER_ARGS="--no-sandbox"
ENV PUPPETEER_ARGS=${PUPPETEER_ARGS}

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

# Download the Chromium build used by patchright plus its OS libraries
RUN npx patchright install --with-deps chromium

COPY . /app
RUN mkdir -p /app/data

ENTRYPOINT [ "node", "index.js" ]
