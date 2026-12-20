
FROM node:22-alpine

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY gateway-server.js api-gateway.js gateway-store.js ./

ENV PUBLIC=1
ENV CODESCALE_GATEWAY_DIR=/data

VOLUME /data

CMD ["node", "gateway-server.js", "--public"]
