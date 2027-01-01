# Sourced by ios.sh: sign-in details for the temporary role accounts (roles.mjs setup).
for who in viewer fan; do for f in email password; do
  k="QA_ROLE_$(echo ${who}_$f | tr a-z A-Z)"
  export "$k=$(node -p "try{require('./e2e/.auth/roles.json').users['$who']['$f']}catch{''}")"
done; done
