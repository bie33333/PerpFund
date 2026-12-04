const fs=require("fs"),path=require("path");
const {Connection,Keypair,PublicKey,Transaction,TransactionInstruction,SystemProgram,sendAndConfirmTransaction}=require("@solana/web3.js");
const conn=new Connection("https://api.devnet.solana.com","confirmed");
const kp=Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(process.env.HOME,".config/solana/id.json"),"utf8"))));
const TOKEN=new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
(async()=>{
  const owner=kp.publicKey;
  const acct=Keypair.generate();
  const ownerPk=PublicKey.default;
  const rent=await conn.getMinimumBalanceForRentExemption(165);
  const tx=new Transaction().add(
    SystemProgram.createAccount({fromPubkey:kp.publicKey,newAccountPubkey:acct.publicKey,lamports:rent,space:165,programId:TOKEN}),
    new TransactionInstruction({programId:TOKEN,keys:[{pubkey:acct.publicKey,isSigner:false,isWritable:true},{pubkey:new PublicKey("8zGuJQqwhZafTah7Uc7Z4tXRnguqkn5KLFAP8oV6PHe2"),isSigner:false,isWritable:false}],data:Buffer.concat([Buffer.from([18]),owner.toBuffer()])})
  );
  try{
    const sig=await sendAndConfirmTransaction(conn,tx,[kp,acct],{commitment:"confirmed"});
    console.log("initialize_account3 OK",sig);
    const info=await conn.getAccountInfo(acct.publicKey);
    console.log("data len",info.data.length,"owner field",new PublicKey(info.data.subarray(32,64)).toBase58());
  }catch(e){
    console.log("FAIL",e.message);
    if(e.logs)console.log(e.logs.join("\n"));
  }
})();
