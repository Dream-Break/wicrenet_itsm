FROM node:22-alpine
RUN apk add --no-cache git
WORKDIR /app
COPY server/package*.json ./server/
RUN npm --prefix server ci --omit=dev
COPY server ./server
COPY extensions-seed ./extensions-seed
EXPOSE 3100
CMD ["node", "server/src/index.js"]
