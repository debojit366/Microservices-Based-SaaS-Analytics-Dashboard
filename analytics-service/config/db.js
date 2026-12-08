import mongoose from "mongoose";

// Open the Mongoose connection shared by the worker's event and daily aggregation models.
export const connectDB=async()=>{

    await mongoose.connect(process.env.MONGO_URI);

    console.log("Mongo Connected");

}