FROM node:20-alpine
WORKDIR /app
# Chromium: lib/revasureOfferSearch.ts opens Revasure's offer page in it (headless) so the lenders are asked.
RUN apk add --no-cache chromium nss freetype harfbuzz ca-certificates ttf-freefont
COPY package*.json ./
RUN npm install
COPY . .
RUN npx prisma generate
EXPOSE 4000
CMD ["npm", "start"]
