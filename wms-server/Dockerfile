FROM node:22-alpine
WORKDIR /app
COPY server.js ./
COPY public ./public
ENV PORT=8223 NODE_ENV=production
EXPOSE 8223
VOLUME ["/app/data"]
CMD ["node", "server.js"]
