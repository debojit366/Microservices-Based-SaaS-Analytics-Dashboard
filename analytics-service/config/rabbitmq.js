import amqp from "amqplib";

let channel;
let connection;

export const connectRabbitMQ = async (retries = 10, delay = 3000) => {
  for (let i = 0; i < retries; i++) {
    try {
      connection = await amqp.connect(process.env.RABBITMQ_URL);
      channel = await connection.createChannel();

      await channel.assertQueue(process.env.QUEUE_NAME, {
        durable: true,
      });

      console.log("RabbitMQ Connected");

      connection.on("close", () => {
        console.error("RabbitMQ connection closed. Reconnecting...");
        channel = null;
        setTimeout(() => connectRabbitMQ(), delay);
      });

      connection.on("error", (err) => {
        console.error("RabbitMQ connection error:", err.message);
      });

      return;
    } catch (err) {
      console.log(
        `RabbitMQ not ready (attempt ${i + 1}/${retries}): ${err.message}`
      );
      if (i === retries - 1) {
        throw new Error("Could not connect to RabbitMQ after max retries");
      }
      await new Promise((res) => setTimeout(res, delay));
    }
  }
};

export const getChannel = () => channel;
export const getQueueName = () => process.env.QUEUE_NAME;