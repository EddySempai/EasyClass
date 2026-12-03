FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
COPY apks ./apks
ENV NODE_ENV=production
ENV CLOUD_MODE=1
EXPOSE 3000
CMD ["node", "src/server.js"]
