import { Link } from 'wouter';
import { AuthPage } from '@/pages/login';

/** Creating an account is the same step as signing in: the first sign-in creates it. */
export default function Signup() {
  return (
    <AuthPage
      title="Create an account"
      description="Track your submissions and take part in discussion around research on the map. Choose a display name afterwards from your dashboard."
      footer={<>Already have an account? <Link href="/login" className="text-primary hover:underline">Sign in</Link></>}
    />
  );
}
