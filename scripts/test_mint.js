const fs=require("fs"),path=require("path");
const {Connection,Keypair,PublicKey,Transaction,TransactionInstruction,SystemProgram,sendAndConfirmTransaction}=require("@solana/web3.js");
const conn=new Connection("https://api.devnet.solana.com","confirmed");
const kp=Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(process.env.HOME,".config/solana/id.json"),"utf8"))));
const TOKEN=new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
(async()=>{
  const mint=Keypair.generate();
  const rent=await conn.getMinimumBalanceForRentExemption(82);
  const data=Buffer.concat([Buffer.from([20,6]),kp.publicKey.toBuffer(),Buffer.from([0,0,0,0])]);
  const tx=new Transaction().add(
    SystemProgram.createAccount({fromPubkey:kp.publicKey,newAccountPubkey:mint.publicKey,lamports:rent,space:82,programId:TOKEN}),
    new TransactionInstruction({programId:TOKEN,keys:[{pubkey:mint.publicKey,isSigner:false,isWritable:true}],data})
  );
  try{
    const sig=await sendAndConfirmTransaction(conn,tx,[kp,mint],{commitment:"confirmed"});
    console.log("initialize_mint2 OK",sig);
    const info=await conn.getAccountInfo(mint.publicKey);
    console.log("mint authority",new PublicKey(info.data.subarray(4+1,4+1+32)).toBase58(),"decimals",info.data[4]);
  }catch(e){console.log("FAIL",e.message); if(e.logs)console.log(e.logs.join("\n"));}
})();
