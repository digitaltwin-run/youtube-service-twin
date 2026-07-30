FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY baseline ./baseline
COPY src ./src
ENV HOST=0.0.0.0
EXPOSE 8080
USER node
CMD ["node", "src/server.mjs"]
